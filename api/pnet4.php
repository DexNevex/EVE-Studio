<?php
/**
 * PNET Studio helper for PNETLab 4.x, which has no plain JSON endpoint for
 * open lab sessions or host load (v8 has /status/api.php and pnq-sysmon.php).
 *
 *   GET ?action=sessions  -> {data:[{session,name,path,owner,pod,can_manage,nodes_total,nodes_running}]}
 *   GET ?action=sysmon    -> {cpu,mem,disk}  (0-100, -1 when unknown)
 *
 * Auth: the PNET session cookie (unetlab_session / token) must match a user
 * row that was active in the last hour, the same session PNET itself uses.
 * Admins see every session; other users see the ones they own or joined.
 *
 * DB access is a read-only MySQL account (SELECT on three tables, and only the
 * needed users columns) whose credentials live in /etc/pnet-studio/db.ini,
 * readable by root and www-data only. Without that file this answers 503.
 */
header('Content-Type: application/json');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function out($x) { echo json_encode($x); exit; }
function fail($code, $m) { http_response_code($code); out(['status' => 'fail', 'message' => $m]); }

$cfg = @parse_ini_file('/etc/pnet-studio/db.ini');
if (!$cfg || empty($cfg['user'])) fail(503, 'Studio helper is not configured on this server');
try {
    $db = new PDO('mysql:host=localhost;dbname=' . ($cfg['name'] ?? 'pnetlab_db') . ';charset=utf8',
        $cfg['user'], $cfg['password'] ?? '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
} catch (Exception $e) {
    fail(503, 'Studio helper cannot reach the database');
}

/* ---- auth ---------------------------------------------------------------- */
$cookie = (string) ($_COOKIE['unetlab_session'] ?? ($_COOKIE['token'] ?? ''));
if (!preg_match('/^[A-Za-z0-9-]{16,128}$/', $cookie)) fail(401, 'not authenticated');
$q = $db->prepare('SELECT pod, role, online_time FROM users WHERE cookie = :c LIMIT 2');
$q->execute(['c' => $cookie]);
$rows = $q->fetchAll(PDO::FETCH_ASSOC);
if (count($rows) !== 1 || (int) $rows[0]['online_time'] < time() - 3600) fail(401, 'not authenticated');
$me = $rows[0];
$pod = (int) $me['pod'];
$role = (string) $me['role'];
$isAdmin = ($role === '0' || strtolower($role) === 'admin');

$action = $_GET['action'] ?? '';

/* ---- sysmon -------------------------------------------------------------- */
if ($action === 'sysmon') {
    $cpu = function () {
        $l = @file('/proc/stat');
        if (!$l) return null;
        $p = preg_split('/\s+/', trim($l[0]));
        $idle = (int) $p[4] + (int) ($p[5] ?? 0);
        $total = 0;
        for ($i = 1; $i < count($p); $i++) $total += (int) $p[$i];
        return [$idle, $total];
    };
    $a = $cpu(); usleep(200000); $b = $cpu();
    $c = -1;
    if ($a && $b && $b[1] > $a[1]) $c = (int) round(100 * (1 - ($b[0] - $a[0]) / ($b[1] - $a[1])));
    $m = -1;
    $mi = @file_get_contents('/proc/meminfo');
    if ($mi && preg_match('/MemTotal:\s+(\d+)/', $mi, $t) && preg_match('/MemAvailable:\s+(\d+)/', $mi, $v) && $t[1] > 0)
        $m = (int) round(100 * (1 - $v[1] / $t[1]));
    $d = -1;
    $dt = @disk_total_space('/opt/unetlab'); $df = @disk_free_space('/opt/unetlab');
    if ($dt) $d = (int) round(100 * (1 - $df / $dt));
    out(['cpu' => $c, 'mem' => $m, 'disk' => $d]);
}

/* ---- sessions ------------------------------------------------------------ */
if ($action === 'sessions') {
    $member = function ($s) use ($pod) {
        if ((int) $s['lab_session_pod'] === $pod) return true;
        foreach (explode(',', (string) $s['lab_session_joined']) as $j) {
            if (trim($j) !== '' && (int) trim($j) === $pod) return true;
        }
        return false;
    };
    $all = $db->query('SELECT lab_session_id, lab_session_pod, lab_session_joined, lab_session_path FROM lab_sessions')
        ->fetchAll(PDO::FETCH_ASSOC);
    $visible = array_values(array_filter($all, function ($s) use ($isAdmin, $member) { return $isAdmin || $member($s); }));
    if (!$visible) out(['data' => []]);

    $ids = array_map(function ($s) { return (int) $s['lab_session_id']; }, $visible);
    $in = implode(',', $ids); // integers only
    $tally = [];
    foreach ($db->query('SELECT node_session_lab AS lab, COUNT(*) AS tot, ' .
        'SUM(CASE WHEN node_session_running = 1 THEN 1 ELSE 0 END) AS run ' .
        "FROM node_sessions WHERE node_session_lab IN ($in) GROUP BY node_session_lab") as $r) {
        $tally[(int) $r['lab']] = [(int) $r['tot'], (int) $r['run']];
    }
    $owners = [];
    $pods = implode(',', array_unique(array_map(function ($s) { return (int) $s['lab_session_pod']; }, $visible)));
    foreach ($db->query("SELECT pod, username, name FROM users WHERE pod IN ($pods)") as $u) {
        $owners[(int) $u['pod']] = trim((string) $u['username']) ?: (trim((string) $u['name']) ?: ('pod ' . $u['pod']));
    }
    $rows = [];
    foreach ($visible as $s) {
        $sid = (int) $s['lab_session_id'];
        $path = (string) $s['lab_session_path'];
        $o = (int) $s['lab_session_pod'];
        $t = $tally[$sid] ?? [0, 0];
        $rows[] = [
            'session' => $sid,
            'name' => preg_replace('/\.unl$/i', '', basename($path)) ?: $path,
            'path' => $path,
            'owner' => $owners[$o] ?? ('pod ' . $o),
            'pod' => $o,
            'can_manage' => $isAdmin || $member($s),
            'nodes_total' => $t[0],
            'nodes_running' => $t[1],
        ];
    }
    usort($rows, function ($a, $b) { return $b['session'] - $a['session']; });
    out(['data' => $rows]);
}

/* ---- network watcher (packet flow) ------------------------------------------
 *   GET  ?action=lw&session=N                 -> {active, snapshot:{ts,taps}, links}
 *   POST ?action=lw_start&session=N {filters} -> {status:'started', links, interfaces}
 *   POST ?action=lw_stop&session=N            -> {status:'stopped'}
 * Same contract as PNET v8's /pnq-linkwatch.php. Links are resolved here from
 * the lab file and node_sessions; the root broker (/opt/pnet-studio-watch)
 * validates everything again and runs the capture. */
if (in_array($action, ['lw', 'lw_start', 'lw_stop'], true)) {
    define('LW_DIR', '/dev/shm/pnet-watch');
    define('LW_SOCK', '/run/pnet-studio-watch/broker.sock');
    $sid = (int) ($_GET['session'] ?? 0);
    if ($sid <= 0) fail(400, 'no lab session');
    $q = $db->prepare('SELECT lab_session_id, lab_session_pod, lab_session_joined, lab_session_path FROM lab_sessions WHERE lab_session_id = :s');
    $q->execute(['s' => $sid]);
    $ls = $q->fetch(PDO::FETCH_ASSOC);
    if (!$ls) fail(404, 'lab session not found');
    $isMember = ((int) $ls['lab_session_pod'] === $pod);
    foreach (explode(',', (string) $ls['lab_session_joined']) as $j) {
        if (trim($j) !== '' && (int) trim($j) === $pod) $isMember = true;
    }
    if (!$isMember && !$isAdmin) fail(403, 'not your lab session');
    $wid = $pod . '_' . $sid;
    $f = function ($s) use ($wid) { return LW_DIR . '/' . $wid . $s; };

    $broker = function ($req) {
        $s = @stream_socket_client('unix://' . LW_SOCK, $en, $es, 5);
        if (!$s) return ['ok' => false, 'error' => 'The packet watcher service is not running on this server'];
        stream_set_timeout($s, 30);
        fwrite($s, json_encode($req) . "\n");
        $line = fgets($s);
        fclose($s);
        $r = json_decode((string) $line, true);
        return is_array($r) ? $r : ['ok' => false, 'error' => 'No answer from the packet watcher service'];
    };

    // Lab links -> live taps (vunl<node_session_id>_<iface_id>), as on v8.
    $resolve = function () use ($db, $ls, $sid) {
        $base = realpath('/opt/unetlab/labs');
        $file = realpath('/opt/unetlab/labs/' . ltrim((string) $ls['lab_session_path'], '/'));
        if (!$base || !$file || strpos($file, $base . '/') !== 0) return null;
        // Read as a string: with the entity loader off (no external entities),
        // PHP 7 also refuses simplexml_load_file on a local path.
        $src = @file_get_contents($file);
        if ($src === false) return null;
        $prev = libxml_disable_entity_loader(true);
        $xml = @simplexml_load_string($src, 'SimpleXMLElement', LIBXML_NONET);
        libxml_disable_entity_loader($prev);
        if (!$xml) return null;
        $ns = [];
        $q = $db->prepare('SELECT node_session_nid, node_session_id FROM node_sessions WHERE node_session_lab = :s');
        $q->execute(['s' => $sid]);
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) $ns[(int) $r['node_session_nid']] = (int) $r['node_session_id'];
        $live = function ($tap) {
            $flags = @file_get_contents('/sys/class/net/' . $tap . '/flags');
            return $flags !== false && (hexdec(trim($flags)) & 1);
        };
        $netNames = [];
        foreach ($xml->xpath('//topology/networks/network') ?: [] as $n) $netNames[(int) $n['id']] = (string) $n['name'];
        $nets = [];
        foreach ($xml->xpath('//topology/nodes/node') ?: [] as $node) {
            $nid = (int) $node['id'];
            if (!isset($ns[$nid])) continue;
            foreach ($node->interface as $i) {
                if ((string) $i['type'] !== 'ethernet') continue;
                $net = (int) $i['network_id'];
                if ($net <= 0) continue;
                $tap = 'vunl' . $ns[$nid] . '_' . (int) $i['id'];
                $nets[$net][] = ['tap' => $tap, 'node_id' => $nid, 'node_name' => (string) $node['name'],
                                 'iface_name' => (string) $i['name'], 'live' => $live($tap)];
            }
        }
        $links = []; $taps = [];
        foreach ($nets as $net => $members) {
            $up = array_values(array_filter($members, function ($m) { return $m['live']; }));
            if (!$up) continue;
            if (count($members) === 2) {
                usort($members, function ($a, $b) { return $a['node_id'] - $b['node_id']; });
                $m = $members[0]['live'] ? $members[0] : $members[1];
                $links[] = ['key' => 'n' . $net, 'tap' => $m['tap'], 'network_id' => $net, 'flip' => !$members[0]['live'],
                    'src' => ['node_id' => $members[0]['node_id'], 'name' => $members[0]['node_name'], 'iface' => $members[0]['iface_name']],
                    'dst' => ['node_id' => $members[1]['node_id'], 'name' => $members[1]['node_name'], 'iface' => $members[1]['iface_name']]];
                $taps[] = $m['tap'];
            } else {
                foreach ($up as $m) {
                    $links[] = ['key' => 'n' . $net . '_' . $m['node_id'], 'tap' => $m['tap'], 'network_id' => $net, 'flip' => false,
                        'src' => ['node_id' => $m['node_id'], 'name' => $m['node_name'], 'iface' => $m['iface_name']],
                        'dst' => ['network_id' => $net, 'name' => $netNames[$net] ?? ('Net' . $net)]];
                    $taps[] = $m['tap'];
                }
            }
        }
        return ['links' => $links, 'taps' => array_values(array_unique($taps))];
    };

    if ($action === 'lw') {
        @touch($f('.hb'));
        $snap = json_decode((string) @file_get_contents($f('.json')), true);
        if (!is_array($snap) || !isset($snap['ts']) || microtime(true) - $snap['ts'] > 10) out(['active' => false]);
        $links = json_decode((string) @file_get_contents($f('.links.json')), true);
        $links = is_array($links) ? $links : [];
        // Self-heal every ~8 s: nodes started or links added after the watch began.
        if (@filemtime($f('.recheck')) < time() - 8) {
            @touch($f('.recheck'));
            $raw = json_decode((string) @file_get_contents($f('.filters.json')), true);
            $conf = json_decode((string) @file_get_contents($f('.conf.json')), true);
            $res = $resolve();
            if (is_array($raw) && is_array($conf) && $res && $res['taps']) {
                $now = $res['taps']; sort($now);
                $armed = (array) ($conf['interfaces'] ?? []); sort($armed);
                if ($now !== $armed) {
                    $r = $broker(['verb' => 'start', 'watch_id' => $wid, 'interfaces' => $now, 'filters' => $raw]);
                    if (!empty($r['ok'])) { @file_put_contents($f('.links.json'), json_encode($res['links'])); $links = $res['links']; }
                }
            }
        }
        out(['active' => true, 'snapshot' => ['ts' => $snap['ts'], 'taps' => $snap['taps'] ?? []], 'links' => $links]);
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail(405, 'POST required');
    if ($action === 'lw_stop') {
        $broker(['verb' => 'stop', 'watch_id' => $wid]);
        foreach (['.links.json', '.filters.json', '.recheck'] as $s) @unlink($f($s));
        out(['status' => 'stopped']);
    }
    // lw_start
    $body = json_decode(file_get_contents('php://input'), true);
    $in = is_array($body) && isset($body['filters']) && is_array($body['filters']) ? $body['filters'] : [];
    if (count($in) < 1 || count($in) > 6) fail(400, 'between 1 and 6 filters');
    $filters = [];
    foreach (array_values($in) as $x) {
        if (!is_array($x)) fail(400, 'bad filter');
        $id = (string) ($x['id'] ?? ''); $preset = (string) ($x['preset'] ?? '');
        if (!preg_match('/^[a-z][a-z0-9]{0,15}$/', $id) || !preg_match('/^[a-z0-9]{1,16}$/', $preset)) fail(400, 'bad filter');
        $filters[] = ['id' => $id, 'preset' => $preset];
    }
    $res = $resolve();
    if (!$res) fail(400, 'Could not read this lab');
    if (!$res['taps']) { http_response_code(400); out(['status' => 'fail', 'error' => 'no_links', 'message' => 'no running nodes with connected ethernet interfaces']); }
    $r = $broker(['verb' => 'start', 'watch_id' => $wid, 'interfaces' => $res['taps'], 'filters' => $filters]);
    if (empty($r['ok'])) fail(502, $r['error'] ?? 'The packet watcher did not start');
    @file_put_contents($f('.links.json'), json_encode($res['links']));
    @file_put_contents($f('.filters.json'), json_encode($filters));
    @unlink($f('.recheck'));
    out(['status' => 'started', 'watch_id' => $wid, 'links' => $res['links'], 'interfaces' => count($res['taps'])]);
}

fail(400, 'unknown action');
