[![License](https://img.shields.io/badge/license-MIT-green.svg)](https://github.com/in0ho1no/HCPWorks/blob/main/hcpworks/LICENSE)
[![VSCode Extension Test](https://github.com/in0ho1no/HCPWorks/actions/workflows/unittest.yml/badge.svg)](https://github.com/in0ho1no/HCPWorks/actions/workflows/unittest.yml)
[![Release](https://img.shields.io/github/v/release/in0ho1no/HCPWorks)](https://github.com/in0ho1no/HCPWorks/releases)
[![Known Vulnerabilities](https://snyk.io/test/github/in0ho1no/HCPWorks/badge.svg?targetFile=hcpworks/package.json)](https://snyk.io/test/github/in0ho1no/HCPWorks?targetFile=hcpworks/package.json)

日本語版の README.md は <[こちら](README.md)>.

# About HCPWorks

HCPWorks is a VS Code extension that makes .hcp files easier to work with.
You can list modules, preview HCP charts side by side, and export them as images.

## What You Can Do

- List \module entries in a .hcp file
- Preview the selected module beside the editor
- Refresh the preview automatically when the source file of the selected module is rewritten (on save, by Git, and so on)
- Export charts as PNG, SVG, WebP, or JPEG
- Copy the chart to the clipboard
- Remember the view state (zoom, scroll position, table pane height) per module while the preview stays open
- Highlight the wire line under the mouse pointer (click to keep it highlighted)
- Change the preview level
- Use syntax highlighting, folding, file icons, and bracket completion

![previewHCPCharts](https://raw.githubusercontent.com/in0ho1no/HCPWorks/main/hcpworks/resources/videos/previewHCPCharts.gif)

## Quick Start

1. Open a .hcp file.
1. Select the \module you want to preview from HCP Module List in the Explorer.
1. The preview opens beside the editor and updates automatically when you save the file. The preview and the module list also update when the file is rewritten outside the editor, for example when you switch branches in Git. Unsaved edits do not update them.
1. To export an image, use the save button in the preview panel.
1. To change the rendered level, use HCP Preview Level.
1. Zoom the preview with Ctrl + wheel. If you lose track of where you are while zoomed in, use Reset View in the toolbar at the top of the preview (or double-click the chart) to return to the original view.
1. Hover over a wire line between the process and data sections to thicken that wire from end to end, so you can follow which process connects to which data even in a crowded chart. Wires drawn on top of each other along the same line are thickened together. The highlight does not appear in exported or copied images.
1. Click a wire line to keep it highlighted after the pointer leaves. Clicking another wire moves the highlight to that wire, and clicking a place without wires clears it. While a wire is kept highlighted, other wires are still thickened on hover. Double-clicking (which resets the zoom) does not change it. However, when you double-click somewhere other than the kept wire, that wire becomes thin for a moment and then thick again, because the first click takes effect before the second click undoes it. This happens whether or not the chart is zoomed. The kept highlight is cleared when the content of the preview changes, for example when you save an edit or switch to another module. It does not appear in exported or copied images.
1. To paste the chart into another application, use Copy Image in the toolbar to copy it to the clipboard as a PNG.
1. The zoom, the scroll position, and the table pane height are remembered per module **while the preview panel stays open**. The 20 most recently viewed modules are kept, so switching back to one of them restores its view. Closing the preview panel discards the state, and the next preview starts from the default view.

### Export Formats

- PNG: good default output
- SVG: good for zooming and re-editing
- WebP: good for smaller files
- JPEG: better for photo-like content; thin text and lines may blur

PNG, WebP, and JPEG are rasterized at 2x resolution, except that the scale is reduced when the longer side would exceed 8192 pixels. Saved files use the name <fileName>_<moduleName>.<extension>.
Copying to the clipboard produces a PNG at the same scale.

## HCP Notation

- Indentation level is represented by tabs or 4 spaces
- Leading keywords (such as \module) determine line semantics
- Separate a keyword from the text that follows it with a half-width space. A tab is not recognized as a separator (tabs are for indentation only)
- Everything from `#` to the end of the line is a comment. Placing it at the start of a line comments out the whole line
- To use `#` as a literal character instead of starting a comment, write `\#` (the `\` is not rendered)

```text
\module sampleModule
\kind modified
\scope public
\data inputValue
\data result
\in inputValue
\mod Validate the input
\out result
\return Exit normally
```

### Notation Allowed at Level 0

| Notation | Meaning | Notes |
| --- | --- | --- |
| \module | Start module | Must be written with a module name |
| \kind | Module change type | Place between \module and \table. Rendered under Name as kind: value and included in exports |
| \scope | Module visibility | Place between \module and \table. Rendered under Name as scope: value and included in exports |
| \table | Supplementary table | Place between \module and \data. CSV-like format; \table title adds a caption. Table content is not included in image exports |

### Notation Allowed at Level 0 or Deeper

| Notation | Meaning | Notes |
| --- | --- | --- |
| \data | Data definition | If duplicated, the first definition is used. \data (note) can render supplementary text |
| \fork | Conditional branch | - |
| \true | True branch | Used under \fork |
| \false | False branch | Used under \fork |
| \branch | Non-boolean branch | - |
| \repeat | Loop | - |
| \mod | Process step | Main processing description |
| \return | End processing | - |

### Additional Notation Allowed at Level 0 or Deeper

| Notation | Meaning | Notes |
| --- | --- | --- |
| \in | Input data | At minimum level it is module input; otherwise process input |
| \out | Output data | At minimum level it is module output; otherwise process output |
| \drop | Discarded output | Written like \out, but intentionally not connected to the data area and not rendered |

For data-name matching between \data and \in / \out, <ins> / <del> tags are ignored.

### Supplementary Note Notation

A whole line enclosed by (...) or （...） is rendered as grey italic supplementary text.

- Applied when trimmed content starts with ( or （ and ends with ) or ）
- In the process area, a pass-through vertical line is used so flow lines remain continuous
- In the data area, \data (note) shows supplementary text

### Text Decoration

You can decorate inline text, including in \mod lines and \table cells.

| Notation | Meaning | Notes |
| --- | --- | --- |
| \<del>...\</del> | Deletion | Rendered with strikethrough and pink-ish background |
| \<ins>...\</ins> | Addition/Change | Rendered with green-ish background |

Tags must be properly paired. Nested/mixed/unmatched tags are treated as notation errors.

## Configuration

Search for HCPWorks in VS Code Settings to change these options.

| Setting Key | Description |
| --- | --- |
| hcpworks.SvgBgColor | Background color for preview and export |
| hcpworks.WireColorTable | Wire color list |
| hcpworks.headerDisplay.showName | Show or hide Name |
| hcpworks.headerDisplay.showScope | Show or hide scope |
| hcpworks.headerDisplay.showKind | Show or hide kind |

## Editor Support

- Syntax highlighting for .hcp files
- Folding for \module and \table blocks
- Dedicated file icon for .hcp files
- Auto-closing and auto-surrounding brackets and quotes

## Pre-release Checks

Run the following command from the repository root:

```bash
bash ./39_release_check.sh
```

[39_release_check.sh](./39_release_check.sh) runs the existing scripts unchanged in this order:

1. [20_check_vulnerabilities.sh](./20_check_vulnerabilities.sh)
1. [21_update.sh](./21_update.sh)
1. [22_check_overrides.sh](./22_check_overrides.sh)
1. [30_pre-test.sh](./30_pre-test.sh)
1. [31_test.sh](./31_test.sh)
1. [32_build.sh](./32_build.sh)

If a script fails, execution stops with its exit code. The vulnerability fix prompt remains interactive, and skipping fixes retains the existing script's behavior. Review the diff afterward, as dependencies and the lockfile may be updated.

## Known Issues

See [GitHub issues](https://github.com/in0ho1no/HCPWorks/issues) for known problems.

## Release Notes

See [CHANGELOG](https://github.com/in0ho1no/HCPWorks/blob/main/hcpworks/CHANGELOG.md).
