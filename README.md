# PNET Studio

A modern web UI for network labs on **EVE-NG**, **PNET v8** and **PNETLab 4.x**. It runs on the lab server at `/studio/`, next to the standard interface, and uses the same login.

- **Lab browser:** folders and labs with a live topology preview, search, sort, bulk move/export/delete, drag-and-drop import
- **Workbench:** drag devices onto the canvas, snap-to-grid, pan/zoom, connect mode, right-click menus, text notes, live node status
- **Multi-select:** Shift/Cmd-click, Shift-drag a box, or Cmd/Ctrl+A; drag the group to rearrange it, start/stop/delete it from the panel or right-click menu
- **Topology lock (L):** stops moving, adding, linking and deleting, while nodes can still be started, stopped and opened. Remembered per lab in this browser
- **Inspector:** start/stop/wipe, console, save config, edit node, interface list with peers
- **Console dock:** tabbed consoles under the topology, pop-out windows you can resize, paste that types into the device line by line (Cmd+V, Ctrl+Shift+V, Shift+Insert or the Paste button)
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
  sudo apt install ./pnet-studio_2.1_all.deb
  ```
- **From a clone:** `git clone https://github.com/DexNevex/EVE-Studio && sudo ./EVE-Studio/install.sh`

The installer works out whether it's on EVE-NG, PNET v8 or PNETLab 4.x; pass `--flavor eve|8|4` to override. It copies the app to `/opt/pnet-studio` and adds one Apache config (`/etc/apache2/conf-available/pnet-studio.conf`). Upgrading EVE-NG or PNET doesn't touch either. Run it again to update.

**Uninstall:** `sudo ./install.sh --uninstall` (or `sudo apt remove pnet-studio`).

## Platform notes

| | EVE-NG | PNET v8 | PNETLab 4.x |
|---|---|---|---|
| Consoles | HTML5 (Guacamole). Sign in with "In the browser (HTML5)" | Built-in xterm.js, plus PNET's VNC/RDP page | HTML5 (Guacamole) |
| Packet capture | `capture://` link, needs EVE's client integration pack | Wireshark in the browser | Wireshark in the browser |
| Link conditioning, link up/down | Not available | Yes | Yes |
| Packet flow (live packets on links) | Not available | Yes | Needs a separate watcher service |
| Open labs list | The lab open in this browser | All sessions | All sessions; the installer adds a read-only DB account |

EVE-NG support is new and has been tested against a mock of the EVE-NG API, not yet on many real servers. Please open an issue if something doesn't work.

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
