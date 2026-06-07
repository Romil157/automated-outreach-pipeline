# CLI Outreach Pipeline

![Node.js](https://img.shields.io/badge/Node.js-v18+-green.svg)

A fully automated CLI application that takes a single seed domain and executes an end-to-end cold outreach pipeline -- from finding lookalike companies to sending personalized emails -- with zero manual steps after the initial input.

## Pipeline Architecture

```
seed domain --> Ocean.io --> Prospeo (Search) --> Prospeo (Enrich) --> [Safety Check] --> Brevo
                 (lookalike     (decision-          (verified           (Y/N)        (send
                  companies)     makers)             work emails)                     outreach)
```

| Stage | Service | Input | Output |
|-------|---------|-------|--------|
| 1 | Ocean.io | Seed domain | List of lookalike company domains |
| 2 | Prospeo | Each company domain | C-suite / VP LinkedIn profiles |
| 3 | Prospeo | LinkedIn URLs | Verified work email addresses |
| 4 | Safety Check | All contacts | User Y/N confirmation |
| 5 | Brevo | Confirmed contacts | Personalized outreach emails sent |

Every stage's output is the next stage's input. No human touches the data in between.

## Prerequisites

- **Node.js** (v18+ recommended, uses native `fetch`)
- **NPM** (Node Package Manager)
- Active API Keys for **Ocean.io**, **Prospeo**, and **Brevo**

## Installation

1. Clone the repository
   ```bash
   git clone <repository_url>
   cd seed
   ```

2. Install dependencies
   ```bash
   npm install
   ```

3. Configure environment variables

   Copy `.env.example` to `.env` and fill in your credentials:
   ```bash
   cp .env.example .env
   ```

   | Variable | Description |
   |----------|-------------|
   | `OCEAN_API_KEY` | Ocean.io API token (Account Settings > API Tokens) |
   | `PROSPEO_API_KEY` | Prospeo API key (app.prospeo.io/api) |
   | `BREVO_API_KEY` | Brevo V3 API key (app.brevo.com) |
   | `SENDER_EMAIL` | Your verified sender email in Brevo |

## Usage

Provide a single seed domain. The pipeline does everything after that.

### Using Node directly
```bash
# Default seed domain (stripe.com)
node index.js

# Custom seed domain
node index.js "hubspot.com"
```

### Using the batch script (Windows)
```cmd
run.bat
run.bat "hubspot.com"
```

### Using npm
```bash
npm start
```

## How It Works

1. You provide one seed domain (a company you know is a strong customer).
2. **Ocean.io** expands the seed into a list of lookalike companies with similar firmographics.
3. **Prospeo** surfaces C-suite and VP-level decision-makers with LinkedIn profiles for each company.
4. **Prospeo** resolves each LinkedIn profile into a verified work email.
5. A **safety checkpoint** displays all contacts and asks for confirmation before sending.
6. **Brevo** dispatches personalized outreach emails to each confirmed contact.

## Error Handling and Resilience

- **Retry with exponential backoff** on rate-limited (429) and failed requests (up to 3 retries)
- **De-duplication** of company domains and LinkedIn profiles
- **Graceful degradation** -- if one company or contact fails, the pipeline continues with the rest
- **Missing data handling** -- contacts without LinkedIn URLs or unresolvable emails are skipped, not crashed
- **Strict env validation** -- exits immediately with a clear error if any API key is missing

## Project Structure

```
seed/
  index.js          # Main pipeline (all 5 stages)
  package.json      # Dependencies (dotenv only)
  run.bat           # Windows batch script
  .env              # Your API keys (gitignored)
  .env.example      # Template for .env
  .gitignore        # Excludes .env, node_modules, logs
  README.md         # This file
```
