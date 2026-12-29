# The Crew's Pokestall: inventory demo

A sample of the inventory app for a small shop that sells Pokémon and One Piece cards on Telegram.

**Try it:** https://crewspokestall-sample.pages.dev

A short tutorial walks you through it. All the stock, buyers and sales are made up.

## What the app does

- Keeps every card with what it cost, its asking price and its market price
- Shows sales against spending, stock value and profit by month
- Reads a Telegram chat export and works out who claimed each card first
- Holds offers to be accepted or declined, and lists other replies to be checked
- Tracks who still has to pay and writes each buyer's total
- Keeps each buyer's purchase history

## How it is built

Plain JavaScript, HTML and CSS with no framework. The real app runs on Cloudflare Pages and Functions with a D1 (SQLite) database behind a sign-in.

This demo has no server. It keeps the sample data in your browser and starts fresh each time the page loads.

## Run it on your computer

```
python -m http.server 8000 --directory site
```

Then open http://localhost:8000.

## What is here

- `site/` is the demo exactly as it is published
- `src/` is the code written for the demo: the sample data and the tutorial

Card pictures are loaded from public card sites. Pokémon and One Piece artwork belongs to its owners, who are not connected to this project.
