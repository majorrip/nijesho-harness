# Nijesho Harness

**An AI assistant for your own files, in Bangla and English.** Nijesho (নিজস্ব) means "one's own". It is a Windows app
that reads your documents, does the sums, writes Word, Excel and PowerPoint files, looks things up on the web and runs
jobs on a schedule. You choose the AI: a small one on your own PC, a server in your office, or an online service.

Made by [Atif Karim](https://atifkarim.xyz).

![A chat that adds up a sales file and writes a report, then answers in Bangla](docs/chat.png)

| An agent as a workflow, with if and else | A spreadsheet beside the chat |
|---|---|
| ![Workflow of a job search agent](docs/agent.png) | ![Excel editor next to a chat](docs/excel.png) |

<sub>The pictures use made-up data.</sub>

## What it does

- **Works on your files.** Opens Word, Excel, PowerPoint, PDF, CSV and code. It asks before it changes a file in your
  folder, and a whole job can be undone, also after a restart.
- **Any AI.** Ollama on the same PC, any OpenAI-compatible server, or online services with a key or an OpenRouter sign-in.
- **Bangla that is hard to read elsewhere.** Old Bijoy documents are turned into Unicode, and scanned pages are read with
  Tesseract, with uncertain words marked.
- **Agents.** Workflows with if and else that start at a set time and go on where they stopped after a restart.
- **Plugins and skills.** Speaks the Model Context Protocol (MCP), with lists of ready-made plugins, skills and agents
  that are fetched from their makers only when you add them.
- **Private data guard.** When it is on, phone numbers, account numbers, emails and your own list of words become labels
  before text goes to an AI outside your computer or office.
- **Editors, web browser and terminal beside the chat**, plus dictation and meeting notes that stay on the PC.

## How it is built

| Part | What it is |
|---|---|
| `rust/src` | The program, about 13,700 lines of Rust (axum, tokio, wry/tao). It opens files, talks to the AI and runs the agents |
| `web` | The screen, plain JavaScript without a framework, shown in the app's own WebView2 window |
| `ui/screen.html` | The layout, turned into `web/screen.js` by `tools/compile.py` |
| `web/office` | The Word, Excel and PowerPoint editors |
| `web/py` | Python in the browser (Pyodide), for calculations |
| `tests` | Tests that start the app with a stand-in AI and use it as its own page does |
| `packaging` | The Windows installer and signed updates |

## Build and test

Linux is for development; the app people use is the Windows one.

```sh
# Ubuntu 24.04, with Rust installed
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libxdo-dev libssl-dev tesseract-ocr tesseract-ocr-ben
pip install pytest httpx fastapi uvicorn cryptography python-docx openpyxl

# The PDF library is not in this repository
pip download --no-deps --only-binary=:all: --platform manylinux_2_17_x86_64 -d /tmp/pdf pypdfium2==5.16.1
unzip -j /tmp/pdf/pypdfium2-*.whl pypdfium2_raw/libpdfium.so -d rust/parts

cd rust && cargo build && cargo test && cd ..
python3 -m pytest tests
```

The Windows installer: `python packaging/build.py dist`. It needs the `x86_64-pc-windows-gnu` Rust target, mingw-w64 and
NSIS. To make your own signed updates, make your own keys first with `packaging/sign.py`.

## Where it stands

Version 0.11.2, an early version. Known limits:

- Email and calendar need your own Google client ID for now.
- Voice, the tray icon and updates have not been tried on many real Windows PCs yet.
- The installer is not code-signed, and there is no public download yet.

## Licence

Open source under the [Apache License 2.0](LICENSE). Copyright 2026 Atif Karim. You may use, change and share the code,
also in paid products, as long as you keep the licence and the [notice](NOTICE). The licence does not cover the Nijesho
name and logo, so please give your own version another name.

The parts made by others keep their own licences, listed in [LICENSES.txt](LICENSES.txt).
