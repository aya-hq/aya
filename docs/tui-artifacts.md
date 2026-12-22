# Project artifacts

Terminal and Conversation sessions in a project share an artifact library. The Conversation view shows artifacts in a drawer beside the messages (see `experimental-conversation-gui.md`). A terminal
pane gets the same four kinds through the `aya` CLI and shows them in the same drawer, beside the terminal.

```
aya present --title <t> --html <file|->          # self-contained HTML/CSS/JS, up to 2 MiB, no network
aya present --title <t> --image <file>           # PNG, JPEG, WebP or SVG, up to 8 MiB
aya present --title <t> --table <json file|->    # {"columns":[...],"rows":[[...]]}, 12 columns, 200 rows
aya present --title <t> --metric <value> [--description <d>]
    [--id <artifact>]   update that artifact in place (the drawer shows the new content, revision +1)
    [--no-open]         store it without showing it
    [--asset <path>]    attach media used by JS; repeat for multiple files
aya artifact list [--json]
aya artifact open <id>
```

`-` reads the HTML or table JSON from stdin. `aya present` prints the artifact id. `aya capabilities` lists both
commands. The brief Aya gives an agent at launch ("Tell the agent about aya" in the preset; Claude, Codex, Grok,
opencode, Pi and Antigravity) has one line telling it to show charts, tables, diagrams, HTML reports, images and metrics
with `aya present`, never as ASCII art, so it presents without being asked to. The Conversation view's developer
instructions say the same for its `aya_present` tool.

`aya present` and `aya artifact open` open the drawer of the pane that ran them, on that artifact. This also works in a
Conversation, and for a pane that is not on screen: its drawer is open when you get to it. Nothing takes the keyboard from
the terminal. The artifact opens in a window of its own only when there is no pane to show it in: the command ran outside
Aya's panes, or no Aya window has the pane's project open.

Every terminal header has an artifacts button (the Conversation view's cube icon with the count, labelled "Artifacts (N)").
It opens and closes the drawer, and is coloured while an artifact of the project has not been seen. The drawer pages
through the artifacts, searches their contents, and saves HTML and images or opens them in the browser. "Open window"
shows any of them in its own window. Escape or × closes the drawer. A narrow pane shows the drawer over the terminal.

HTML can contain `<video controls src="./demo.mp4">`, WebM sources, audio, captions and local video posters.
Aya copies these files into the artifact automatically. Paths resolve beside the HTML file; for stdin they resolve from
the CLI's working directory. Use `--asset clip.mp4` plus `window.ayaWidget.asset('clip.mp4')` for a JS-created player.
Media is streamed separately from the HTML, with seeking support; each file can be up to 256 MiB, with 32 files and
512 MiB total per artifact. External media and iframe players stay blocked.

- HTML runs in the same isolated `aya-widget:` frame as in the Conversation view: no Node, filesystem, network or Aya
  API access. `window.ayaWidget.suggest(text)` copies the text to the clipboard (there is no conversation to receive it).
- Terminals in the same project list, open and update the same artifact IDs. Other projects have separate lists.
- Artifacts are kept on disk per pane under `AYA_HOME/tui-artifacts/` (the pane's newest 50, in at most 32 MiB) and
  come back after Aya restarts. Aya holds the newest 100 across all panes. Project artifacts survive closing their
  original terminal. Older terminal files acquire a project when Aya can match their terminal ID to a saved project.
  Earlier GUI artifacts join the library when their conversation reconnects. The project library keeps the latest
  revision. Conversations also keep their own revision history.
- Main-process code can read the project's artifacts with `paneTuiArtifacts(terminalId)` (electron/tui-artifacts.ts): full
  `GuiArtifact`s, newest first, as the Conversation view's artifact drawer takes them.
