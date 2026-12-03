[BrewVault guide](./README.md) › Settings

# Plugin settings

Open **Settings → BrewVault** to configure the plugin.

| Setting | Default | Effect |
| --- | --- | --- |
| Choose theme | Player's Handbook | Controls the live preview and normal HTML/PDF export appearance, unless a note sets [`bv_theme`](./properties.md). |
| Custom styles | None | **Import style…** adds a style from a Homebrewery share link or a `.css` file, as a selectable theme; **Manage styles…** lists them to filter, update or remove. See [Custom styles](#custom-styles). |
| Web images in notes | On | Shows images a note links to on the web, such as `![](https://i.imgur.com/…)`, in the preview and in exports. Off renders without contacting any website. See [Online files](#online-files). |
| Default edition | 2024 | Edition used by the block picker and by insert commands that do not name one. See [Commands](./commands.md#inserting-blocks). |
| Edition-specific block commands | Off | Adds a command for each edition's variant of a block, such as **Insert PHB 2014: Spell**, so it can have its own hotkey. Takes effect immediately. See [Commands](./commands.md#inserting-blocks). |
| Mobile PDF export | Browser handoff | Mobile method used by the generic and theme-specific PDF commands: **Browser handoff** or **Direct PDF (image pages)**. Desktop always exports directly. See [Mobile support](./mobile.md#pdf-export). |
| Export folder | `BrewVault-Exports` | Sets the vault-relative output folder. BrewVault creates it automatically. |
| Page width (px) | `816px` | Controls rendered page width; the default represents 8.5 inches at 96 CSS dpi. |
| Page height (px) | `1056px` | Controls rendered page height; the default represents 11 inches at 96 CSS dpi. |
| Re-render debounce (ms) | `250ms` | Sets how long BrewVault waits after typing before refreshing the preview. |

Custom export paths remain unchanged. Installations using the former exact
default `BrewVault Exports` are automatically migrated to `BrewVault-Exports`.

## Custom styles

**Import style…** (in settings, or the **Import style…** command) adds a
style from one of three sources:

- **From Homebrewery**: paste a brew's or theme's **Share** link, such as
  `https://homebrewery.naturalcrit.com/share/tyl4b20vH9uJ`, or just its share
  id. BrewVault reads the brew's Style tab and the user themes it is built on,
  as Homebrewery does, and draws it over the matching bundled theme (5e PHB,
  5e DMG, Blank or SRD/Unearthed Arcana). Edit links are private and are
  refused; use the Share link.
- **Choose from vault…**: a `.css` file in the vault. Images and fonts it
  names with relative paths, such as `url(art/page.jpg)`, are read from the
  vault, relative to the stylesheet, and embedded.
- **Choose from computer…**: a `.css` file anywhere else. Relative paths
  cannot be read from there, so put the stylesheet in the vault when it has
  its own files.

An **Importing…** window shows what is being read and downloaded; **Cancel**
stops the import without adding anything.

The style is named after the brew's title or the file. To choose another
name, add this tag inside a CSS comment:

```css
/* @brewvault-theme: Midnight Parchment */

.brewvault-theme-custom .brewPage {
	background: #171717;
	color: #f3ead3;
}
```

If the name is taken, BrewVault adds a number, such as `Frostmaiden Style (2)`.

**Manage styles…** opens a list of your styles, with a filter box. A globe
icon marks styles that need the internet, because they load files from the
web each time pages render. **Update** reads a Homebrewery or vault style again from where it came from,
keeping its name and online choice; **Remove** deletes it after asking.
Removing the selected style returns **Choose theme** to the default Player's
Handbook theme, and notes whose `bv_theme` names it fall back to the selected
theme.

### Homebrewery CSS

Homebrewery CSS works as it is. BrewVault adjusts it so it only styles
BrewVault pages: rules for `.page`, `:root`, `html` and `body` apply to the
rendered pages. A stylesheet from a file is drawn over the 5e PHB theme, as
on Homebrewery; to build on another bundled theme, add
`/* @brewvault-base: dmg */` (or `phb`, `srd`, `blank`, `blank-dark`, or `none`).

The **Download** button on a Homebrewery share page saves the brew's
**text**, as a `.txt` file, not its style. Paste that text into a note with
`bv_theme` set to the imported style to see the theme's demo document.

### Online files

Many Homebrewery themes name files on the web: stylesheets pulled in with
`@import` (often fonts), and images in `url()`. Before contacting any of
them, BrewVault lists every address and how the CSS uses it (`@import`,
`@font-face src` or `url()`), and asks what to do:

| Choice | Effect |
| --- | --- |
| **Download now** | Downloads the files once and embeds them in the style. It then works offline, in the preview and in PDFs. |
| **Load from the web** | Keeps the addresses, like Homebrewery: the files load each time pages render. The style stays small, but without an internet connection those files are missing. Stylesheets named by `@import` are still downloaded once, because BrewVault cannot load them later. |
| **Leave them out** | Contacts nothing. Declarations that use those files are left out, so the base theme's own parchment, borders and fonts show there. |

**Update** keeps the choice made at import.

If files cannot be found or downloaded, a **Some files are missing** window
lists each one with the reason: the server's answer (such as HTTP 404),
a file that was not an image or font, or the vault path BrewVault looked at.
You can **Try again** (for example after adding the file or reconnecting),
switch to **Load from the web instead**, **Import without** them, or
**Cancel**.

When a PDF is exported with an online style, or with web images in the note,
BrewVault waits for those files. If some do not load, a window lists them and
asks whether to **Cancel export** or export without them.

**Web images in notes** works the same way for images written in a note,
such as `![cover](https://i.imgur.com/…)`. Turn it off to keep rendering
fully offline; such images then show their description in a dashed box.

A style can be up to 16 MB with its embedded files; the stylesheet text
itself can be up to 256 KB. Styles are stored in the plugin's settings.

Styles, fonts, and images you import or download belong to their authors.
You are responsible for having permission to use them and to share exports
that contain them; see
[Your responsibility for content](../../README.md#your-responsibility-for-content).

## Rendered blocks in notes

**Rendered blocks in notes** (on by default) draws `{{monster,frame}}` stat
blocks and `{{quote}}`, `{{note}}` and `{{descriptive}}` boxes as rendered in
Live Preview and Reading view, without the preview pane. Reload Obsidian after
changing it.

The source stays plain Homebrewery Markdown, so it still pastes into
Homebrewery and exports as before; BrewVault never rewrites it.

- **Live Preview:** a block is drawn while the cursor is outside it, framed by
  its start and end tags, with an edit icon on hover. Click it to see and edit
  the source; move away to see it drawn again. Source mode always shows the text.
- **Reading view:** the block is drawn once, as a card.
- **Theme:** the note's `bv_theme`, else the theme setting. Add `wide` to the
  classes (`{{monster,frame,wide`) for a two-column card.

**Show block labels** (on by default) puts a start and an end label, such as
"Class Table · Frame", around each Homebrewery block in Live Preview, so you can
see where a block begins and ends. While you edit a block's opening or closing
line, its label stays beside the text. Source mode never shows labels: it shows
the Markdown exactly as written. The setting applies at once.

## Theme per note

A note can override **Choose theme** with a `bv_theme` property. See
[Note properties](./properties.md#bv_theme-theme-for-one-note).
