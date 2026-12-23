# CutWise

Lumber purchase optimizer. Takes your project's bill of materials and available stock, then tells you what to buy and how to cut it to minimize total cost.

## How It Works

1. Enter the pieces you need (dimensions, quantity, whether they can be glued)
2. Enter available stock (or load presets for common lumber sizes)
3. Click **Optimize**
4. Get solutions ranked by price, each showing a purchase list and cut assignments

## Features

- **2D guillotine cutting** — boards can be ripped and crosscut
- **Edge glue-up support** — combines narrower boards to make wider panels
- **Multiple stock types** — dimensional lumber, hardwood (board-foot pricing), sheet goods
- **ILP solver** — integer linear programming for provably optimal results
- **Visual cut diagrams** — SVG per-board layouts with hover highlighting
- **Label scanner** — snap a lumber-yard tag to pre-fill a stock row (Tesseract OCR)
- **Cloud save (optional)** — sign in with Google to sync projects and stock lists across devices (Firebase Firestore). Without sign-in the app still runs; project save/export require sign-in today (local-first mode is in progress).

## Usage

Serve with any HTTP server (ES modules require it):

```bash
cd cutwise
python3 -m http.server 8070
# Open http://localhost:8070
```

## Settings

- **Kerf width** — blade waste per cut (default 0.125")
- **Min glue strip width** — narrowest strip allowed in a glue-up (default 2")
- **Max glue joints** — maximum joints per glued panel (default 4)
- **Overage margin** — extra material per piece for squaring/sanding (default 0.5")

Set overage to 0 if you cut precisely and don't need trimming allowance.

## Running Tests

```bash
npm test
```

(Equivalent to `node --test tests/*.js`.)

## Tech Stack

Vanilla HTML + CSS + JS. No framework, no build step. Uses [javascript-lp-solver](https://github.com/nickmccurdy/javascript-lp-solver) for the ILP engine, [Firebase](https://firebase.google.com/) for optional cloud save, and [Tesseract.js](https://tesseract.projectnaptha.com/) for the label scanner.
