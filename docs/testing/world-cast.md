# War-Era Student Exchange World & `journal8.online` Character Bible (Editable Baseline)

> **Owner Editing Note**: This Markdown file is live inside **Sync Console -> Memory Tooling -> Indexed Docs** (`docs/testing/world-cast.md`). Edit any name, swap detail, NPC household member, or memory log row directly; both human UX walkthroughs (`docs/testing/ux-script.md`) and PostgreSQL/RLS test fixtures align to this roster.

## 1. World Premise & Strict 8-Country Geography

- **Timeline & Shared Reality**: Present day ("here and now"), layered directly on top of real global headlines as countries drift toward active conflict.
- **Strictly 8 Countries Only (Zero External Countries)**: Every protagonist, origin family home, and Student Exchange bedroom sits inside **exactly these 8 countries**—and nowhere else:
  1. `USA` (Chicago)
  2. `Palestine` (Ramallah)
  3. `Israel` (Haifa)
  4. `Ukraine` (Kharkiv)
  5. `Russia` (Kazan)
  6. `China` (Chengdu)
  7. `Iran` (Shiraz)
  8. `Nigeria` (Lagos)
- **Rule of Non-Domicile & Bedroom Swaps**: Every one of the 8 teenagers originates in one of the 8 countries and lives inside a **different** one of the 8 countries (`origin != residence`) through **four reciprocal Student Exchange bedroom swaps** (`1 <-> 5`, `2 <-> 3`, `6 <-> 7`, `4 <-> 8`).
- **How the 8 Connected on ExoNovel**:
  1. **Original Reading & Co-Writing Invites**: The eight writers already found each other on ExoNovel by reading and collaborating across works:
     - **Circle A**: `1` (**Maya**) invited `2` (**Tariq**), `3` (**Noam**), and `4` (**Olena**) onto ExoNovel.
     - **Circle B**: `5` (**Ilya**) invited `6` (**Mei-Ling**), `7` (**Dara**), and `8` (**Chidi**) onto ExoNovel.
  2. **Student Exchange Campaign Promotional Email**: ExoNovel sends a Student Exchange promotional email to `5` (**Ilya Morozov**). During exchange registration, ExoNovel asks applicants to nominate an existing collaborator for a reciprocal **home / bedroom swap**—so `5` (**Ilya**) invites `1` (**Maya Vance**) into the exchange (`1 <-> 5`), followed symmetrically by pairs `2 <-> 3`, `6 <-> 7`, and `4 <-> 8`.
- **The Unifying Publication (`journal8.online`)**: Living in each other's family homes under intensifying geopolitical tension, all 8 teenagers unite their Scratchpads and dispatches into a shared collaborative online family newspaper aspiring to publish at **`journal8.online`**—reporting what actually happens in the bedrooms, kitchens, transit stops, and schools of those 8 cities.
- **Sims-Like Persistent Context & Memory Ledger**: Every exchange promise, household conflict, Loro edit, notification, and published article maps to persistent PostgreSQL records (`user_profiles`, `user_personas`, `invites`, `groups`, `scratchpads`, `scratchpad_collaborators`, `scratchpad_updates`, `works`, `notifications`) so characters retain grounded world memory across sessions.

---

## 2. Main Cast (8 Protagonists — Exact 8-Country Bijection)

Each protagonist carries a verified **DIF `did:peer:4` (`numalgo 4`)** owner identity (`Ed25519` Multikey -> `0x0200` multicodec genesis document -> Base58BTC SHA2-256 multihash matching `crates/server/src/db.rs::build_did_peer_4_pair`) plus distinct `@Persona` pen names.

### 1. Maya Vance (`@mvance`) — Originally Chicago, `USA` -> Living in Kazan, `Russia` (Swap `1 <-> 5`)
- **Age / Origin / Exchange Residence**: 17 · Origin: Chicago, `USA` · Exchange Home: Ilya's bedroom above Marina's apartment in Kazan, `Russia`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmbtwa3YaRrixcpagAVw8pjupvXfhcuD8rE2sxxpP4bAaP`
- **Primary `@Persona` DID**: `did:peer:4zQmf2NQNc5izycx7sNMq56QVxcFMF6BqVZoC4s1CdhYre9q`
- **Active Personas**: `@Maya Vance` (`journal8.online` managing editor), `@Lakefront Dispatch` (anonymous homefront notebooks)
- **ExoNovel Social / Exchange Chain**: Joined first; invited `2` (**Tariq**), `3` (**Noam**), and `4` (**Olena**) to ExoNovel; accepted `5` (**Ilya**)'s Student Exchange home-swap invite.
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Marina Morozova** (Ilya's mother hosting Maya in Kazan, `Russia`)
  - **Caleb Vance** (Maya's brother hosting Ilya back in Chicago, `USA`)

### 2. Tariq Darwish (`@tariq_d`) — Originally Ramallah, `Palestine` -> Living in Haifa, `Israel` (Swap `2 <-> 3`)
- **Age / Origin / Exchange Residence**: 16 · Origin: Ramallah, `Palestine` · Exchange Home: Noam's desk and port-view room in Haifa, `Israel`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmNfBxeexG8ZfXHf2c4hNWiAAJXv4vyNZMCyAycL81dPRE`
- **Primary `@Persona` DID**: `did:peer:4zQmVQ6h44M1coQaM4XqC5mQcgEAw766LHH7pjsXbYewWKoH`
- **Active Personas**: `@Tariq D.` (`ar` / `en` dispatch & poetry), `@Olive Line` (`journal8.online` Mediterranean desk)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `1` (**Maya**); swapped bedrooms directly with `3` (**Noam**).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Yael Shalev** (Noam's sister still studying near the port in Haifa, `Israel`)
  - **Sitti Salma** (Tariq's grandmother tending the rooftop cistern in Ramallah, `Palestine`)

### 3. Noam Shalev (`@noam_s`) — Originally Haifa, `Israel` -> Living in Ramallah, `Palestine` (Swap `3 <-> 2`)
- **Age / Origin / Exchange Residence**: 17 · Origin: Haifa, `Israel` · Exchange Home: Tariq's family study beside Sitti Salma's terrace in Ramallah, `Palestine`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmQGBBGKNWB8JuDGtHsdchixtmWU5YZ7ihTXTV1LG6Swvk`
- **Primary `@Persona` DID**: `did:peer:4zQmf6Cm1fuYbecAj4XXnAgWmThzTDG5J7RFLuQKWZ5HVWkB`
- **Active Personas**: `@Noam S.` (`he` / `en` essays), `@Port Watch` (`journal8.online` sound & curfew log)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `1` (**Maya**); swapped bedrooms directly with `2` (**Tariq**).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Sitti Salma** (Tariq's grandmother hosting Noam in Ramallah, `Palestine`)
  - **Yael Shalev** (Noam's sister writing from Haifa, `Israel`)

### 4. Olena Kovalenko (`@olena_k`) — Originally Kharkiv, `Ukraine` -> Living in Lagos, `Nigeria` (Swap `4 <-> 8`)
- **Age / Origin / Exchange Residence**: 16 · Origin: Kharkiv, `Ukraine` · Exchange Home: Chidi's family house on Lagos Mainland, `Nigeria`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmf2Z84zXemUfkHts1HmTe1gKQAt8jcuh3Z3vzsxRVxTTx`
- **Primary `@Persona` DID**: `did:peer:4zQmSZyMUUYGYXuLqDuY38F54Y7xWo3XZDjmtyBbuNVfdaLQ`
- **Active Personas**: `@Olena K.` (`uk` / `en` grid & blackout log), `@Siren Margin` (`journal8.online` late-night fiction)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `1` (**Maya**); swapped bedrooms with `8` (**Chidi**).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Amaka Okafor** (Chidi's twin sister managing the generator fuel ledger in Lagos, `Nigeria`)
  - **Bohdan Kovalenko** (Olena's cousin repairing transformers in Kharkiv, `Ukraine`)

### 5. Ilya Morozov (`@ilya_m`) — Originally Kazan, `Russia` -> Living in Chicago, `USA` (Swap `5 <-> 1`)
- **Age / Origin / Exchange Residence**: 17 · Origin: Kazan, `Russia` · Exchange Home: Maya's lakefront bedroom in Chicago, `USA`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmTN5jTqAW9RqmGurBkPzgWNVTHuayUqgwi7wNjaKawq3v`
- **Primary `@Persona` DID**: `did:peer:4zQmW1LL218YgmxRVrXaCskrCTvvtBmXa6mu1bK58TqqNaoq`
- **Active Personas**: `@Ilya M.` (`ru` / `en` screenplay scenes), `@Quiet Relay` (`journal8.online` systems & transit column)
- **ExoNovel Social / Exchange Chain**: Invited `6` (**Mei-Ling**), `7` (**Dara**), and `8` (**Chidi**) onto ExoNovel; received the ExoNovel Student Exchange promotional email and invited `1` (**Maya**) into the `1 <-> 5` bedroom swap.
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Caleb Vance** (Maya's brother hosting Ilya in Chicago, `USA`)
  - **Marina Morozova** (Ilya's mother hosting Maya in Kazan, `Russia`)

### 6. Mei-Ling Chen (`@meiling_c`) — Originally Chengdu, `China` -> Living in Shiraz, `Iran` (Swap `6 <-> 7`)
- **Age / Origin / Exchange Residence**: 16 · Origin: Chengdu, `China` · Exchange Home: Dara's family courtyard upstairs room in Shiraz, `Iran`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmfLEDn6rLd6FGLbpRPK6NSA67kYGrXdzka3HSfZ56q1NU`
- **Primary `@Persona` DID**: `did:peer:4zQmNP64vBQEDke53BNg7a3gYibQz6fwvHYjrea8dHR8jTLN`
- **Active Personas**: `@Mei-Ling` (`zh` / `en` nonfiction), `@Silk Corridor` (`journal8.online` trade & airspace reporter)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `5` (**Ilya**); swapped bedrooms directly with `7` (**Dara**).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Parisa Shirazi** (Dara's older sister pharmacist hosting Mei-Ling in Shiraz, `Iran`)
  - **Uncle Chen** (Mei-Ling's supply-chain uncle hosting Dara in Chengdu, `China`)

### 7. Dara Shirazi (`@dara_s`) — Originally Shiraz, `Iran` -> Living in Chengdu, `China` (Swap `7 <-> 6`)
- **Age / Origin / Exchange Residence**: 17 · Origin: Shiraz, `Iran` · Exchange Home: Mei-Ling's loft beside Uncle Chen's tea warehouse in Chengdu, `China`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmV689cQKwjC6gTq2ATvn6dBH2Px8YqKXk8CMoiGdN8KSQ`
- **Primary `@Persona` DID**: `did:peer:4zQmNkMYLZxE6ew53kk6NBM8SoeaBEQGihtg7fpeqqy3kmjP`
- **Active Personas**: `@Dara S.` (`fa` / `en` poetry), `@Lantern Margin` (`journal8.online` midnight voice memos & verse)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `5` (**Ilya**); swapped bedrooms directly with `6` (**Mei-Ling**).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Uncle Chen** (Mei-Ling's uncle hosting Dara in Chengdu, `China`)
  - **Parisa Shirazi** (Dara's sister hosting Mei-Ling in Shiraz, `Iran`)

### 8. Chidi Okafor (`@chidi_o`) — Originally Lagos, `Nigeria` -> Living in Kharkiv, `Ukraine` (Swap `8 <-> 4`)
- **Age / Origin / Exchange Residence**: 17 · Origin: Lagos, `Nigeria` · Exchange Home: Olena's insulated corner bedroom in Kharkiv, `Ukraine`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmUmjk42SWcPGiwuSzXvFxP2eBrKNZBmX7oz8Vesddjxeg`
- **Primary `@Persona` DID**: `did:peer:4zQmR9UFFti3QbEFW8sjjz1X9fL9ft9GqwVoG7RMmNchd99t`
- **Active Personas**: `@Chidi O.` (`en` dispatches & essays), `@Substation Beat` (`journal8.online` soundscape & poetry column)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `5` (**Ilya**); swapped bedrooms directly with `4` (**Olena**).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Bohdan Kovalenko** (Olena's cousin hosting Chidi in Kharkiv, `Ukraine`)
  - **Amaka Okafor** (Chidi's twin sister hosting Olena in Lagos, `Nigeria`)

---

## 3. Exchange Pairings, Referral Lineage & `journal8.online` Editorial Circles

- **Circle 1 -> Circle 5 Referral & Swap Graph**:
  - `Maya (1)` brought `Tariq (2)`, `Noam (3)`, `Olena (4)` into ExoNovel (`referrals`).
  - `Ilya (5)` brought `Mei-Ling (6)`, `Dara (7)`, `Chidi (8)` into ExoNovel (`referrals`).
  - ExoNovel Student Exchange promotional email lands in `Ilya (5)`'s inbox -> `Ilya (5)` invites `Maya (1)` to swap bedrooms (`USA <-> Russia`), bridging Circle A and Circle B into **`journal8.online`** alongside `Tariq <-> Noam` (`Palestine <-> Israel`), `Mei-Ling <-> Dara` (`China <-> Iran`), and `Olena <-> Chidi` (`Ukraine <-> Nigeria`).
- **Editorial Desk 1 — `journal8.online · Front Page Dispatch`**: Owned by **Maya** (`USA -> Russia`) with active **Collaborators** **Tariq** (`Palestine -> Israel`) and **Noam** (`Israel -> Palestine`), testing concurrent RTL (`ar`) / LTR (`en`/`he`) Loro CRDT co-authoring and owner-green vs. collaborator-colored carets.
- **Editorial Desk 2 — `journal8.online · Grid & Fuel Ledger`**: Owned by **Olena** (`Ukraine -> Nigeria`) and **Chidi** (`Nigeria -> Ukraine`) with **Ilya** (`Russia -> USA`) scoped strictly as **`Reader`**, verifying read-only access enforcement, `X-Expected-Did` isolation, and PostgreSQL RLS `NOBYPASSRLS` checks.
- **Editorial Desk 3 — `journal8.online · Airspace & Night Shift`**: Co-written by **Mei-Ling** (`China -> Iran`) and **Dara** (`Iran -> China`), verifying split UI/Writing Input locales (`zh-Hans` / `fa` / `en`), custom **`Groups & Invites`**, and draft graduation via **`Create Work`**.

---

## 4. Sims-Like Persistent World Context & Memory Log

Track cumulative household, relationship, and publication state across PostgreSQL tables so test runs advance one continuous world:

| Memory ID | Actors & Swap Homes | Persistent Event / Shared Context | PostgreSQL Locus | Script Step |
| :--- | :--- | :--- | :--- | :--- |
| `MEM-001` | Ilya (`5`) -> Maya (`1`) | Ilya opened ExoNovel's Student Exchange promo email and invited Maya to trade bedrooms (`Kazan <-> Chicago`), uniting both circles under `journal8.online`. | `notifications` + `invites` + `referrals` | Step 1 |
| `MEM-002` | Maya (`1`), Tariq (`2`), Noam (`3`) | Maya writes from Ilya's Kazan kitchen beside Marina while Tariq (in Noam's Haifa room) and Noam (in Tariq's Ramallah room) co-edit the front-page column with exact dates only. | `scratchpads` + `scratchpad_collaborators` + `scratchpad_updates` | Step 3 |
| `MEM-003` | Olena (`4`), Chidi (`8`) -> Ilya (`5`) | Olena (in Lagos) and Chidi (in Kharkiv) lock `"Grid & Fuel Ledger"` so Ilya holds `Reader`-only proof access while negotiating tone before publication. | `scratchpad_collaborators (role='reader')` | Step 4 |
| `MEM-004` | Mei-Ling (`6`), Dara (`7`) | Mei-Ling (in Shiraz with Parisa) and Dara (in Chengdu with Uncle Chen) graduate `"Airspace & Night Shift"` into a structured `journal8.online` nonfiction feature. | `works` + `work_collaborators` | Step 5 |
| `MEM-005` | Dara (`7`) (`fa`/`en`), Maya (`1`) | `@Lantern Margin` and `@Lakefront Dispatch` personas publish under distinct pen-name `did:peer:4` keys while preserving `owner_did` ownership rules. | `user_personas` + `user_profiles.active_persona_did` | Step 2 |
| `MEM-006` | All 8 Swap Pairs (`journal8.online`) | Credential email edits remain unlocked for Dara while Google SSO locks Maya's verified email; mobile/desktop nav and root-shell Dear World cache hold steady across every switch. | `user_identities` + `device_sessions` | Step 6 |
