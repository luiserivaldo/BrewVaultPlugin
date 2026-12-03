# BrewVault

BrewVault is an Obsidian plugin for turning Markdown notes into themed,
D&D 5e-style documents. Preview your work inside Obsidian, export directly to
PDF using preconfigured themes, or export as HTML and apply custom CSS styles.

## Features

- Live rendered preview that follows the active Markdown note as its source.
- Preconfigured Player's Handbook, Dungeon Master's Guide, SRD / Unearthed
  Arcana, Blank, and Blank (Dark Mode) themes. Blank (Dark Mode) prints light
  text on a dark page that matches Obsidian's dark theme.
- Per-note export options from frontmatter properties: theme, running footer,
  page numbers, Letter or A4 paper, file name, and export subfolder.
- Compiling notes: list notes or whole folders in a `{{bookContent}}` block to
  export them as one paginated preview and PDF.
- Table of contents: generate a Homebrewery `{{toc` list with page numbers
  from a note's headings, including compiled notes.
- Styling inspired by Homebrewery fonts, page measurements, headings, tables,
  notes, descriptive boxes, monster blocks, and page furniture.
- Standard Obsidian Markdown plus Homebrewery-style blocks, inline tags, page
  breaks, column breaks, and wide elements.
- Compact Homebrewery tag labels in the Markdown editor for a seamless workflow
  transition.
- Automatic pagination without changing the source Markdown file.
- Direct PDF export with backgrounds and fonts preserved.
- Self-contained HTML export that can be opened without Obsidian or BrewVault.
- Configurable vault-relative export folder; defaults to the root folder at
  `BrewVault-Exports`.
- Import styles from Homebrewery share links or `.css` files, with the
  choice of downloading their online images and fonts (works offline) or
  loading them from the web as Homebrewery does.
- Runs locally. Desktop requires no external browser, server, or Chromium
  installation. Mobile can either hand the final print step to an installed
  browser or write the PDF directly inside Obsidian.

## Mobile support

Mobile preview scales each page to fit the screen. Mobile PDF export offers two
methods:

- **Browser handoff** (default) saves a self-contained `.brew.html` file and
  hands it to a browser, where you use **Share → Print → Save as PDF**. Text
  stays selectable and searchable.
- **Direct PDF (image pages)** writes the PDF inside Obsidian with no other
  app. Each page is stored as an image, so text is not selectable and files are
  larger.

Pick the default under **Settings → BrewVault → Mobile PDF export**, or run
**Export current file as BrewVault PDF via browser** or **Export current file
as BrewVault PDF directly (image pages)** for a one-off choice. Current
releases are tested on Android only; see
[Mobile support](https://github.com/luiserivaldo/BrewVaultPlugin/blob/main/docs/guide/mobile.md)
for the full comparison.

## Installation

BrewVault 0.7.2 supports desktop and mobile Obsidian `1.7.2` or newer.

1. Download or obtain `manifest.json`, `main.js`, and `styles.css` from the
   BrewVault release package.
2. Create this folder inside your vault:

   ```text
   <vault>/.obsidian/plugins/BrewVaultPlugin/
   ```

3. Copy the three files into that folder.
4. Restart Obsidian, or reload the app without saving.
5. Open **Settings → Community plugins** and enable **BrewVault**.

## Quick start

1. Open a Markdown note and run **BrewVault: Open preview** from the Command
   Palette (`Ctrl/Cmd + P`), or click the scroll icon in the ribbon.
2. Add a Homebrewery-style block, either by typing it or with
   **BrewVault: Insert block…**:

   ```markdown
   {{note
   ##### Rules Note
   This text is displayed as a Homebrewery note.
   }}
   ```

3. Run **BrewVault: Export current file as BrewVault PDF**. The PDF is saved to
   `BrewVault-Exports/` in your vault.

## Network use

BrewVault contacts websites only for what you ask it to, and sends no
telemetry:

- **Import style from Homebrewery** reads the brew from the Homebrewery site
  you link to (`/api/fetch/<share id>`, and `/api/theme/…` for the theme it
  builds on).
- When an imported style names files on the web, BrewVault lists them and
  asks first. **Download now** fetches them once; **Load from the web**
  loads them whenever pages render, from the preview and PDF export.
- **Web images in notes** (on by default) shows images a note links to on
  the web, such as `![](https://i.imgur.com/…)`. Turn it off to render
  without contacting any website.

Everything else, including rendering and PDF export, runs on your device.

## Documentation

| Guide | Covers |
| --- | --- |
| [Commands](https://github.com/luiserivaldo/BrewVaultPlugin/blob/main/docs/guide/commands.md) | Every preview, export, and insert command, plus export file naming. |
| [Markdown syntax](https://github.com/luiserivaldo/BrewVaultPlugin/blob/main/docs/guide/syntax.md) | Blocks, inline tags, stat fields, spacing, page and column breaks, links, and images. |
| [Note properties](https://github.com/luiserivaldo/BrewVaultPlugin/blob/main/docs/guide/properties.md) | `bv_*` properties for a note's theme, footer, page numbers, page size, file name, export folder, and insert edition. |
| [Compiling notes](https://github.com/luiserivaldo/BrewVaultPlugin/blob/main/docs/guide/books.md) | Exporting many notes as one paginated document from links, folders, and note properties. |
| [Table of contents](https://github.com/luiserivaldo/BrewVaultPlugin/blob/main/docs/guide/table-of-contents.md) | Generating a contents list with page numbers from a note's headings. |
| [Settings](https://github.com/luiserivaldo/BrewVaultPlugin/blob/main/docs/guide/settings.md) | Plugin settings and custom CSS themes. |
| [Mobile support](https://github.com/luiserivaldo/BrewVaultPlugin/blob/main/docs/guide/mobile.md) | Mobile preview and the two mobile PDF methods: browser handoff and direct PDF. |

## Your responsibility for content

BrewVault is a formatting tool. It does not host, sell, license, or check
the rights to anything you use with it. Whatever you import, download,
render, or export is your choice and your responsibility:

- **Your own material and the material you bring in.** Notes, images, fonts,
  stylesheets, and Homebrewery brews and themes belong to their authors and
  remain under their licenses and terms. Make sure you have permission to use
  them before importing them, and follow the terms of the sites they come
  from, such as Homebrewery and image or font hosts.
- **Downloading.** **Download now** and **Load from the web** fetch files
  from the addresses a style names, at your request. BrewVault lists those
  addresses first so you can decide; downloading a file does not give you any
  right to use or share it.
- **Sharing exports.** Exported PDFs and HTML files embed the images, fonts,
  and text they use. Check that you may distribute that material before
  sharing or selling an export. Game content published by Wizards of the Coast
  is subject to its own licenses and policies, such as the System Reference
  Document's Creative Commons license and the Fan Content Policy.

To the extent permitted by law, BrewVault's authors and contributors are not
responsible or liable for any copyright, trademark, or other infringement, or
for any other claim, arising from content that users import, download,
render, export, or share with BrewVault. This adds to the warranty disclaimer
and limitation of liability in the [MIT License](./LICENSE). It is not legal
advice; if you are unsure whether you may use some material, ask its owner or
a qualified adviser.

## Accreditation and licensing

BrewVault is inspired by and adapts theme resources from the open-source
[Homebrewery](https://github.com/naturalcrit/homebrewery) project by Scott
Tolksdorf and the NaturalCrit contributors. Homebrewery is distributed under
the MIT License. Vendored theme, font, and decorative-asset notices are kept
with their respective resources.

The project scaffold is adapted from the official, 0BSD-licensed
[Obsidian sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin).
Third-party packages and assets remain subject to their own licenses.

BrewVault is an independent community project and is not affiliated with or
endorsed by NaturalCrit, Obsidian, or Wizards of the Coast. Dungeons & Dragons
and related marks are property of Wizards of the Coast.

BrewVault itself is released under the [MIT License](./LICENSE).
