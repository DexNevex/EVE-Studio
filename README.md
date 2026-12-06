# PNET Studio

A modern web UI for network labs on **EVE-NG**, **PNET v8** and **PNETLab 4.x**. It runs on the lab server at `/studio/`, next to the standard interface, and uses the same login.

- **Lab browser:** folders and labs with a live topology preview, search, sort, bulk move/export/delete, drag-and-drop import
- **Workbench:** drag devices onto the canvas, snap-to-grid, pan/zoom, connect mode, right-click menus, text notes, live node status
- **Multi-select:** Shift/Cmd-click, Shift-drag a box, or Cmd/Ctrl+A; drag the group to rearrange it, start/stop/delete it from the panel or right-click menu
- **Topology lock (L):** stops moving, adding, linking and deleting, while nodes can still be started, stopped and opened. Remembered per lab in this browser
- **Inspector:** start/stop/wipe, console, save config, edit node, interface list with peers
- **Console dock:** tabbed consoles under the topology, pop-out windows you can resize, paste that types into the device line by line (Cmd+V, Ctrl+Shift+V, Shift+Insert or the Paste button)
- **Highlighted console output:** IP/MAC addresses, interfaces, up/down states, syslog severities, errors and prompts get colors, like iTerm2 highlight triggers. Import your own rules from an iTerm2 profile (Settings > Consoles)
- **Node symbols:** colored network-diagram tiles (Affinity set), or line icons
- **Resource meters:** server CPU, RAM and disk in the top bar

## Install

On the server, as root:

```bash
curl -fsSL https://raw.githubusercontent.com/DexNevex/EVE-Studio/main/install.sh | sudo bash
```

Then open `http://<server>/studio/` (or `https://`).

Other ways:

- **Debian package** (from [Releases](https://github.com/DexNevex/EVE-Studio/releases)):
  ```bash
  sudo apt install ./pnet-studio_2.2_all.deb
  ```
- **From a clone:** `git clone https://github.com/DexNevex/EVE-Studio && sudo ./EVE-Studio/install.sh`

The installer works out whether it's on EVE-NG, PNET v8 or PNETLab 4.x; pass `--flavor eve|8|4` to override. It copies the app to `/opt/pnet-studio` and adds one Apache config (`/etc/apache2/conf-available/pnet-studio.conf`). Upgrading EVE-NG or PNET doesn't touch either. Run it again to update.

**Uninstall:** `sudo ./install.sh --uninstall` (or `sudo apt remove pnet-studio`).

## Platform notes

| | EVE-NG | PNET v8 | PNETLab 4.x |
|---|---|---|---|
| Text consoles (highlighting) | Studio's console bridge (installed by default) | PNET's own telnet bridge | Studio's console bridge (installed by default) |
| VNC/RDP consoles | Guacamole. Sign in with "In the browser (HTML5)" | PNET's console page | Guacamole |
| Packet capture | `capture://` link, needs EVE's client integration pack | Wireshark in the browser | Wireshark in the browser |
| Link conditioning, link up/down | Not available | Yes | Yes |
| Packet flow (live packets on links) | Not available | Yes | Needs a separate watcher service |
| Open labs list | The lab open in this browser | All sessions | All sessions; the installer adds a read-only DB account |

EVE-NG support is new and has been tested against a mock of the EVE-NG API, not yet on many real servers. Please open an issue if something doesn't work.

## Console bridge (EVE-NG and PNETLab 4.x)

EVE-NG and PNETLab 4.x show consoles through Guacamole, which sends the screen as pictures, so Studio can't color it. The installer adds a small service, `studio-bridge` (Python standard library, ~300 lines, [deploy/bridge/studio-bridge.py](deploy/bridge/studio-bridge.py)), that gives Studio a text console instead:

- It runs as an unprivileged dynamic user and listens on `127.0.0.1:47380` only. Apache proxies `/studio/ws/` to it.
- For each console it asks the platform's own API, with the browser's session cookie, whether that user can see the node and whether it's running. Only then does it connect to that node's telnet port on localhost. The browser never chooses a host or port, and cross-site requests are refused.
- Without the bridge (`--no-bridge`, or if it's stopped) Studio falls back to Guacamole consoles. Users can also pick Guacamole in Settings.

## How it works

- Plain JavaScript modules with no build step, served as static files. It's compatible with PNET's Content Security Policy (no inline scripts).
- It calls the platform's own REST API with the normal session cookie, so permissions are the same as in the standard UI. `js/api.js` holds the PNET calls and `js/api-eve.js` maps them onto EVE-NG's API.
- **Open Studio by default** (Settings) sets a cookie that makes Apache redirect the landing page to `/studio/` in that browser only. The **Classic UI** button always reaches the standard interface.

## Develop

```bash
python3 dev/mock_eve.py    # mock EVE-NG server: http://localhost:8767/studio/ (any username and password)
```

`./deploy.sh` copies the checkout to a server over SSH and runs the installer there (`PNET_SSH=<ssh host> ./deploy.sh`).

## License

MIT. Node symbols are from [Affinity](https://github.com/ecceman/affinity) (Unlicense). EVE-NG, PNETLab and vendor names belong to their owners; this project isn't affiliated with them.
