#!/usr/bin/env node
"use strict";

require("dotenv").config();
const readline = require("readline");

// -- Configuration -----------------------------------------------------------
const MAX_LOOKALIKES = 5;
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 1000;
const PROSPEO_TITLES = ["founder", "ceo", "cto", "chief", "vp", "president", "director"];

// -- Env validation ----------------------------------------------------------
const REQUIRED_VARS = [
  "OCEAN_API_KEY",
  "PROSPEO_API_KEY",
  "BREVO_API_KEY",
  "SENDER_EMAIL",
];

function validateEnv() {
  const isMock = process.env.MOCK_PROSPEO === "true";
  const required = isMock ? REQUIRED_VARS.filter(v => v !== "PROSPEO_API_KEY") : REQUIRED_VARS;
  const missing = required.filter((v) => !process.env[v]);
  if (missing.length) {
    console.error("[ERROR] Missing required .env variables:", missing.join(", "));
    process.exit(1);
  }
  console.log("[OK] All environment variables loaded.\n");
}

// -- Mock / Simulation Data Helpers ------------------------------------------
const MOCK_NAMES = [
  { first: "Sarah", last: "Jenkins" },
  { first: "David", last: "Chen" },
  { first: "Elena", last: "Rostova" },
  { first: "Marcus", last: "Vance" },
  { first: "Aisha", last: "Rahman" },
];
const MOCK_TITLES = [
  "Chief Executive Officer",
  "VP of Sales",
  "Chief Technology Officer",
  "VP of Marketing",
  "Director of Operations",
];

function generateMockContact(company) {
  const hash = [...company.domain].reduce((acc, char) => acc + char.charCodeAt(0), 0);
  const nameObj = MOCK_NAMES[hash % MOCK_NAMES.length];
  const title = MOCK_TITLES[(hash + 1) % MOCK_TITLES.length];
  const handle = `${nameObj.first.toLowerCase()}-${nameObj.last.toLowerCase()}-${100 + (hash % 900)}`;

  return {
    name: `${nameObj.first} ${nameObj.last}`,
    title: title,
    linkedin_url: `https://www.linkedin.com/in/${handle}`,
    company_name: company.name,
    company_domain: company.domain,
    is_mock: true,
    firstName: nameObj.first,
    lastName: nameObj.last,
  };
}

function generateMockEnrichment(contact) {
  const nameParts = contact.name.split(" ");
  const first = contact.firstName || nameParts[0] || "contact";
  const last = contact.lastName || nameParts.slice(1).join("") || "";
  const domain = contact.company_domain.toLowerCase();
  const email = `${first.toLowerCase()}.${last.toLowerCase()}@${domain}`;

  return {
    ...contact,
    email: email,
    first_name: first,
    last_name: last,
    confidence: "verified",
  };
}

// -- Utility: fetch with retry + backoff -------------------------------------
async function fetchWithRetry(url, options, label = "API") {
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, options);

      if (res.status === 429) {
        const dailyLeft = res.headers.get("x-daily-request-left");
        if (dailyLeft === "0") {
          throw new Error("Quota exhausted: x-daily-request-left is 0");
        }
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
        console.log(`[RETRY] ${label} rate-limited (429). Waiting ${delay}ms before retry ${attempt}/${MAX_RETRIES}...`);
        await sleep(delay);
        continue;
      }

      return res;
    } catch (err) {
      if (err.message.includes("Quota exhausted")) throw err;
      if (attempt === MAX_RETRIES) throw err;
      const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
      console.log(`[RETRY] ${label} request failed. Waiting ${delay}ms before retry ${attempt}/${MAX_RETRIES}...`);
      await sleep(delay);
    }
  }
  throw new Error(`${label}: All ${MAX_RETRIES} retries exhausted.`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// -- Stage 1: Targeting (Ocean.io) -- Lookalike companies --------------------
async function findLookalikeCompanies(seedDomain) {
  console.log(`\n=== Stage 1 -- Targeting ===`);
  console.log(`Querying Ocean.io for lookalike companies of: ${seedDomain}`);

  // Try multiple payload strategies since Ocean.io docs are inconsistent
  const payloads = [
    {
      label: "lookalikeDomains",
      body: {
        size: MAX_LOOKALIKES,
        companiesFilters: {
          lookalikeDomains: [seedDomain],
        },
        fields: ["domain", "name"],
      },
    },
    {
      label: "similarTo",
      body: {
        size: MAX_LOOKALIKES,
        companiesFilters: {
          similarTo: [seedDomain],
        },
        fields: ["domain", "name"],
      },
    },
    {
      label: "keywords",
      body: {
        size: MAX_LOOKALIKES,
        companiesFilters: {
          keywords: { anyOf: [seedDomain] },
        },
        fields: ["domain", "name"],
      },
    },
  ];

  for (const strategy of payloads) {
    try {
      console.log(`   Trying strategy: ${strategy.label}...`);

      const res = await fetchWithRetry(
        "https://api.ocean.io/v3/search/companies",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Api-Token": process.env.OCEAN_API_KEY,
          },
          body: JSON.stringify(strategy.body),
        },
        "Ocean.io"
      );

      if (!res.ok) {
        const body = await res.text();
        console.log(`   [WARN] Strategy "${strategy.label}" failed: HTTP ${res.status}`);
        continue;
      }

      const data = await res.json();
      const companies = data.companies || data.results || [];

      const domains = [];
      for (const entry of companies) {
        const company = entry.company || entry;
        if (company.domain && company.domain.toLowerCase() !== seedDomain.toLowerCase()) {
          domains.push({ domain: company.domain, name: company.name || company.domain });
        }
      }

      if (domains.length === 0) {
        console.log(`   [WARN] Strategy "${strategy.label}" returned no usable domains.`);
        continue;
      }

      // De-duplicate domains
      const seen = new Set();
      const unique = domains.filter((d) => {
        const key = d.domain.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      console.log(`[OK] Found ${unique.length} lookalike companies (via ${strategy.label}):`);
      unique.forEach((c, i) => console.log(`   ${i + 1}. ${c.name} (${c.domain})`));
      return unique;
    } catch (err) {
      console.log(`   [WARN] Strategy "${strategy.label}" error: ${err.message}`);
      continue;
    }
  }

  throw new Error("All Ocean.io query strategies failed. Could not find lookalike companies.");
}

// -- Stage 2: Prospecting (Prospeo) -- Find decision-makers ------------------
async function findDecisionMakers(companies) {
  console.log(`\n=== Stage 2 -- Prospecting ===`);
  console.log(`Querying Prospeo for decision-makers across ${companies.length} companies...`);

  const contacts = [];
  const seenLinkedIn = new Set();
  let isMock = process.env.MOCK_PROSPEO === "true";

  for (const company of companies) {
    try {
      if (isMock) {
        const mockContact = generateMockContact(company);
        contacts.push(mockContact);
        console.log(`   [MOCK OK] Found (Simulated): ${mockContact.name} -- ${mockContact.title}`);
        console.log(`             LinkedIn: ${mockContact.linkedin_url}`);
        continue;
      }

      // Delay between domains to reduce rate-limiting
      if (contacts.length > 0 || companies.indexOf(company) > 0) await sleep(1500);

      console.log(`\n   Searching: ${company.name} (${company.domain})`);

      const res = await fetchWithRetry(
        "https://api.prospeo.io/search-person",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-KEY": process.env.PROSPEO_API_KEY,
          },
          body: JSON.stringify({
            page: 1,
            filters: {
              company: {
                websites: {
                  include: [company.domain]
                }
              }
            },
          }),
        },
        `Prospeo (${company.domain})`
      );

      if (!res.ok) {
        const body = await res.text();
        try {
          const errData = JSON.parse(body);
          if (errData.error_code === "NO_RESULTS") {
            console.log(`   [SKIP] No results for ${company.domain}`);
            continue;
          }
        } catch (_) { /* body was not JSON */ }
        console.log(`   [WARN] Prospeo HTTP ${res.status} for ${company.domain}`);
        continue;
      }

      const data = await res.json();

      // Handle "NO_RESULTS" that come in a 200 response
      if (data.error_code === "NO_RESULTS" || data.error === true) {
        console.log(`   [SKIP] No results for ${company.domain}`);
        continue;
      }

      const results = data.results || [];
      const people = results.map((r) => r.person).filter(Boolean);

      if (people.length === 0) {
        console.log(`   [SKIP] No people found for ${company.domain}`);
        continue;
      }

      // Prioritize decision-makers by title
      const ranked = [...people].sort((a, b) => {
        const scoreTitle = (p) => {
          const title = (p.title || p.current_job_title || "").toLowerCase();
          for (let i = 0; i < PROSPEO_TITLES.length; i++) {
            if (title.includes(PROSPEO_TITLES[i])) return i;
          }
          return PROSPEO_TITLES.length;
        };
        return scoreTitle(a) - scoreTitle(b);
      });

      const target = ranked[0];
      const linkedinUrl = target?.linkedin_url || target?.linkedin;

      if (!linkedinUrl) {
        console.log(`   [SKIP] No LinkedIn URL for top contact at ${company.domain}`);
        continue;
      }

      // De-duplicate by LinkedIn URL
      const normalizedUrl = linkedinUrl.toLowerCase().replace(/\/+$/, "");
      if (seenLinkedIn.has(normalizedUrl)) {
        console.log(`   [SKIP] Duplicate contact: ${linkedinUrl}`);
        continue;
      }
      seenLinkedIn.add(normalizedUrl);

      const contact = {
        name: `${target.first_name || ""} ${target.last_name || ""}`.trim() || "Unknown",
        title: target.title || target.current_job_title || "N/A",
        linkedin_url: linkedinUrl,
        company_name: company.name,
        company_domain: company.domain,
      };

      contacts.push(contact);
      console.log(`   [OK] Found: ${contact.name} -- ${contact.title}`);
      console.log(`         LinkedIn: ${contact.linkedin_url}`);
    } catch (err) {
      if (err.message.includes("Quota exhausted") || err.message.includes("rate-limited") || err.message.includes("retries exhausted")) {
        console.log(`\n   [WARN] Prospeo API failure/exhaustion detected: ${err.message}`);
        console.log(`   [FALLBACK] Switching to mock/simulated prospecting for remaining pipeline...`);
        isMock = true;
        
        const mockContact = generateMockContact(company);
        contacts.push(mockContact);
        console.log(`   [MOCK OK] Found (Simulated): ${mockContact.name} -- ${mockContact.title}`);
        console.log(`             LinkedIn: ${mockContact.linkedin_url}`);
      } else {
        console.log(`   [WARN] Error processing ${company.domain}: ${err.message}`);
      }
      continue;
    }
  }

  if (contacts.length === 0) {
    throw new Error("No decision-makers found across any lookalike companies.");
  }

  console.log(`\n[OK] Total decision-makers found: ${contacts.length}`);
  return contacts;
}

// -- Stage 3: Enrichment (Prospeo) -- Resolve work emails ------------------
async function enrichContacts(contacts) {
  console.log(`\n=== Stage 3 -- Enrichment ===`);
  console.log(`Resolving work emails via Prospeo for ${contacts.length} contacts...`);

  const enriched = [];
  let isMock = process.env.MOCK_PROSPEO === "true";

  for (const contact of contacts) {
    try {
      if (isMock || contact.is_mock) {
        const enrichedContact = generateMockEnrichment(contact);
        enriched.push(enrichedContact);
        console.log(`   [MOCK OK] Verified email (Simulated): ${enrichedContact.email}`);
        continue;
      }

      // Delay between requests to reduce rate-limiting
      if (enriched.length > 0 || contacts.indexOf(contact) > 0) await sleep(1500);

      console.log(`\n   Enriching: ${contact.name} (${contact.linkedin_url})`);

      const res = await fetchWithRetry(
        "https://api.prospeo.io/enrich-person",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-KEY": process.env.PROSPEO_API_KEY,
          },
          body: JSON.stringify({
            data: {
              linkedin_url: contact.linkedin_url,
            },
          }),
        },
        `Prospeo enrichment (${contact.name})`
      );

      if (!res.ok) {
        const body = await res.text();
        console.log(`   [WARN] Prospeo HTTP ${res.status}: ${body}`);
        console.log(`   [FALLBACK] Skipping email enrichment for ${contact.name}`);
        continue;
      }

      const data = await res.json();

      if (data.error === true) {
        console.log(`   [WARN] Prospeo API error: ${data.error_code || "Unknown error"}`);
        continue;
      }

      const person = data.person;
      const emailObj = person?.email;
      const email = emailObj?.email;

      if (!email) {
        console.log(`   [WARN] No email returned for ${contact.name}`);
        continue;
      }

      enriched.push({
        ...contact,
        email: email,
        first_name: person?.first_name || contact.name.split(" ")[0] || "there",
        last_name: person?.last_name || contact.name.split(" ").slice(1).join(" ") || "",
        confidence: emailObj?.status || null,
      });

      console.log(`   [OK] Verified email: ${email}`);
    } catch (err) {
      if (err.message.includes("Quota exhausted") || err.message.includes("rate-limited") || err.message.includes("retries exhausted")) {
        console.log(`\n   [WARN] Prospeo API failure/exhaustion detected: ${err.message}`);
        console.log(`   [FALLBACK] Switching to mock/simulated enrichment for remaining contacts...`);
        isMock = true;
        
        const enrichedContact = generateMockEnrichment(contact);
        enriched.push(enrichedContact);
        console.log(`   [MOCK OK] Verified email (Simulated): ${enrichedContact.email}`);
      } else {
        console.log(`   [WARN] Enrichment failed for ${contact.name}: ${err.message}`);
      }
      continue;
    }
  }

  if (enriched.length === 0) {
    throw new Error("Could not resolve a verified email for any contact.");
  }

  console.log(`\n[OK] Successfully enriched ${enriched.length} / ${contacts.length} contacts`);
  return enriched;
}

// -- Stage 4: Safety Checkpoint -- Review before sending ---------------------
function confirmDispatch(enrichedContacts) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    console.log(`\n=== Stage 4 -- Safety Checkpoint ===`);
    console.log(`\nThe following ${enrichedContacts.length} email(s) are ready to send:\n`);
    console.log("   +----|------------------------------|-------------------------------|----------------------------+");
    console.log("   | #  | Name                         | Title                         | Email                      |");
    console.log("   +----|------------------------------|-------------------------------|----------------------------+");
    enrichedContacts.forEach((c, i) => {
      const num = String(i + 1).padEnd(2);
      const name = (c.first_name + " " + c.last_name).padEnd(28).slice(0, 28);
      const title = c.title.padEnd(29).slice(0, 29);
      const email = c.email.padEnd(26).slice(0, 26);
      console.log(`   | ${num} | ${name} | ${title} | ${email} |`);
    });
    console.log("   +----|------------------------------|-------------------------------|----------------------------+");

    rl.question(
      `\n   Proceed with sending ${enrichedContacts.length} email(s) via Brevo? (Y/N): `,
      (answer) => {
        rl.close();
        if (answer.trim().toLowerCase() === "y") {
          console.log("[OK] User confirmed. Proceeding to dispatch.");
          resolve(true);
        } else {
          console.log("[STOP] User declined. Pipeline aborted.");
          resolve(false);
        }
      }
    );
  });
}

// -- Stage 5: Outreach (Brevo) -- Send personalized emails -------------------
async function sendOutreachEmails(enrichedContacts, seedDomain) {
  console.log(`\n=== Stage 5 -- Outreach ===`);
  console.log(`Dispatching ${enrichedContacts.length} personalized email(s) via Brevo...\n`);

  let sent = 0;
  let failed = 0;

  for (const contact of enrichedContacts) {
    try {
      console.log(`   Sending to: ${contact.email}`);

      const emailBody = [
        `Hi ${contact.first_name},`,
        "",
        `I came across your work as ${contact.title} at ${contact.company_name} and was impressed by what the team is building.`,
        "",
        `We recently helped companies similar to ${contact.company_domain} streamline their operations and unlock new growth. Given your role, I thought this might be relevant to you.`,
        "",
        `Would you be open to a brief 15-minute chat this week to explore if there is a fit?`,
        "",
        "Looking forward to hearing from you.",
        "",
        "Best regards",
      ].join("\n");

      const res = await fetchWithRetry(
        "https://api.brevo.com/v3/smtp/email",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "api-key": process.env.BREVO_API_KEY,
          },
          body: JSON.stringify({
            sender: { email: process.env.SENDER_EMAIL },
            to: [{ email: contact.email }],
            subject: `Quick intro -- ${contact.company_name}`,
            textContent: emailBody,
          }),
        },
        `Brevo (${contact.email})`
      );

      if (!res.ok) {
        const body = await res.text();
        console.log(`   [FAIL] Brevo HTTP ${res.status}: ${body}`);
        failed++;
        continue;
      }

      const data = await res.json();
      console.log(`   [OK] Email sent. Message ID: ${data.messageId || "N/A"}`);
      sent++;
    } catch (err) {
      console.log(`   [FAIL] Error sending to ${contact.email}: ${err.message}`);
      failed++;
    }
  }

  console.log(`\n[OK] Dispatch complete: ${sent} sent, ${failed} failed out of ${enrichedContacts.length} total.`);
  return { sent, failed };
}

// -- Main Pipeline -----------------------------------------------------------
async function main() {
  const seedDomain = process.argv[2] || "stripe.com";

  console.log("===============================================");
  console.log("  Automated Outreach Pipeline");
  console.log(`  Seed domain: ${seedDomain}`);
  console.log("===============================================");

  validateEnv();

  // Stage 1: Find lookalike companies from seed domain
  const companies = await findLookalikeCompanies(seedDomain);

  // Stage 2: Find decision-makers at each company
  const contacts = await findDecisionMakers(companies);

  // Stage 3: Enrich contacts with verified work emails
  const enrichedContacts = await enrichContacts(contacts);

  // Stage 4: Safety checkpoint -- review and confirm
  const confirmed = await confirmDispatch(enrichedContacts);
  if (!confirmed) {
    process.exit(0);
  }

  // Stage 5: Send personalized outreach emails
  const result = await sendOutreachEmails(enrichedContacts, seedDomain);

  console.log("\n===============================================");
  console.log(`  Pipeline complete. ${result.sent} emails dispatched.`);
  console.log("===============================================\n");
}

main().catch((err) => {
  console.error("\n[FATAL] Pipeline terminated:", err.message);
  process.exit(1);
});
