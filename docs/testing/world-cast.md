# "The Indelibles" Student Exchange World & `journal8.online` Character Bible (Editable Baseline)

> **Owner Editing Note**: This Markdown file is live inside **Sync Console -> Memory Tooling -> Indexed Docs** (`docs/testing/world-cast.md`). Edit any name, swap detail, NPC household member, group assignment, or memory log row directly; both human UX walkthroughs (`docs/testing/ux-script.md`) and PostgreSQL/RLS test fixtures align to this roster.

## 1. World Premise, Strict 8-Country Geography & Campaign Mechanics

- **Timeline & Shared Reality**: Present day ("here and now"), layered directly onto real daily global headlines and social media feeds as the eight countries experience heightening geopolitical strain.
- **Strictly 8 Countries Only (Zero External Countries)**: Every protagonist, origin family home, and Student Exchange bedroom sits inside **exactly these 8 countries**—and nowhere else:
  1. `USA` (Chicago)
  2. `Palestine` (Ramallah)
  3. `Israel` (Haifa)
  4. `Ukraine` (Kharkiv)
  5. `Russia` (Kazan)
  6. `China` (Chengdu)
  7. `Iran` (Shiraz)
  8. `Mali` (Gao)
- **Rule of Non-Domicile & Bedroom Swaps**: Every one of the 8 teenagers originates in one of the 8 countries and lives inside a **different** one of the 8 countries (`origin != residence`) through **four reciprocal Student Exchange bedroom swaps** (`1 <-> 5`, `2 <-> 3`, `6 <-> 7`, `4 <-> 8`).
- **How the 8 Connected on ExoNovel & `"The Indelibles"` Campaign**:
  1. **Original Reading & Co-Writing Invites**: The eight writers already discovered each other on ExoNovel before the exchange:
     - **Circle A**: `1` (**Maya**) invited `2` (**Tariq**), `3` (**Noam**), and `4` (**Olena**) onto ExoNovel.
     - **Circle B**: `5` (**Ilya**) invited `6` (**Mei-Ling**), `7` (**Dara**), and `8` (**Moussa**) onto ExoNovel.
  2. **`"The Indelibles"` Student Exchange Campaign Email**: ExoNovel launches **"The Indelibles"** campaign and emails `5` (**Ilya Morozov**), asking applicants to nominate an existing collaborator for a reciprocal **bedroom swap**—so `5` (**Ilya**) invites `1` (**Maya Vance**) into `1 <-> 5`, followed symmetrically by pairs `2 <-> 3`, `6 <-> 7`, and `4 <-> 8`.
- **1-Week Cultural Immersion -> Shared Co-Diary -> `journal8.online`**:
  1. **1-Week Cultural Immersion**: Each teenager spends one full week adjusting to their host household's daily routines—blackout schedules, *grin* evening tea along the Niger River bend, port curfews, ration ledgers, and kitchen debates—before publishing jointly.
  2. **Shared Co-Diary Driven by Daily News & Social Media**: Writers keep a synchronized **Co-diary** inspired by daily news dispatches, social media posts, and neighborhood conversations inside each host city.
  3. **Preserved Local Static Snapshot Copies of Cited Sources**: Whenever a writer cites a news report or social media post inside a Co-diary entry or dispatch, ExoNovel stores a **preserved local static snapshot copy** tied directly to the citing writer's `did:peer:4` account so primary evidence cannot vanish through link rot or platform deletion.
  4. **AI Character Agents & Persistent World Memory**: Every exchange teenager and origin/host household member draws on **persistent world, episodic, and household memory** across PostgreSQL tables (`user_profiles`, `user_personas`, `invites`, `groups`, `scratchpads`, `scratchpad_collaborators`, `scratchpad_updates`, `works`, `notifications`) plus planned citation-snapshot and NPC memory ledgers so AI character agents maintain continuity, promises, and grounded lived context across sessions.
  5. **The Unifying Publication (`journal8.online`)**: Research verification and consensus drafting across the **2+2 all-8 groups** graduate verified Co-diary reporting into the collaborative online family newspaper **`journal8.online`**.

---

## 2. Main Cast (8 Protagonists & Exact Persona Distribution)

Each protagonist carries a verified **DIF `did:peer:4` (`numalgo 4`)** owner identity (`Ed25519` Multikey -> `0x0200` multicodec genesis document -> Base58BTC SHA2-256 multihash matching `crates/server/src/db.rs::build_did_peer_4_pair`).

**Exact Persona Split Across the 8 Cast Members (`1×2 + 4×1 + 3×0 = 6` extra `@Persona` pen names)**:
- **1 character with 2 additional personas**: **Maya (`1`)**
- **4 characters with 1 additional persona each**: **Tariq (`2`)**, **Noam (`3`)**, **Olena (`4`)**, **Dara (`7`)**
- **3 characters with primary identity only (0 additional personas)**: **Ilya (`5`)**, **Mei-Ling (`6`)**, **Moussa (`8`)**

### 1. Maya Vance (`@mvance`) — Originally Chicago, `USA` -> Living in Kazan, `Russia` (Swap `1 <-> 5`)
- **Age / Origin / Exchange Residence**: 17 · Origin: Chicago, `USA` · Exchange Home: Ilya's bedroom above Marina's apartment in Kazan, `Russia`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmbtwa3YaRrixcpagAVw8pjupvXfhcuD8rE2sxxpP4bAaP`
- **Primary `@Persona` DID**: `did:peer:4zQmf2NQNc5izycx7sNMq56QVxcFMF6BqVZoC4s1CdhYre9q`
- **Personas (Primary + 2 additional)**: `@Maya Vance` (primary · `journal8.online` managing coordinator), `@Lakefront Dispatch` (additional #1 · Chicago memory & homefront notes), `@Kazan Kitchen Notes` (additional #2 · host-household cultural immersion diary)
- **ExoNovel Social / Exchange Chain**: Joined first; invited `2` (**Tariq**), `3` (**Noam**), and `4` (**Olena**) to ExoNovel; accepted `5` (**Ilya**)'s `"The Indelibles"` swap invite.
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Marina Morozova** (Ilya's mother hosting Maya in Kazan, `Russia`)
  - **Caleb Vance** (Maya's brother hosting Ilya back in Chicago, `USA`)

### 2. Tariq Darwish (`@tariq_d`) — Originally Ramallah, `Palestine` -> Living in Haifa, `Israel` (Swap `2 <-> 3`)
- **Age / Origin / Exchange Residence**: 16 · Origin: Ramallah, `Palestine` · Exchange Home: Noam's desk and port-view room in Haifa, `Israel`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmNfBxeexG8ZfXHf2c4hNWiAAJXv4vyNZMCyAycL81dPRE`
- **Primary `@Persona` DID**: `did:peer:4zQmVQ6h44M1coQaM4XqC5mQcgEAw766LHH7pjsXbYewWKoH`
- **Personas (Primary + 1 additional)**: `@Tariq D.` (primary · `ar` / `en` dispatch & poetry), `@Olive Line` (additional #1 · `"The Indelibles"` & `journal8.online` Mediterranean verification desk)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `1` (**Maya**); swapped bedrooms directly with `3` (**Noam**); **co-architect of 2 all-8 groups** (Research & Fact Verification + Consensus Creation).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Yael Shalev** (Noam's sister still studying near the port in Haifa, `Israel`)
  - **Sitti Salma** (Tariq's grandmother tending the rooftop cistern in Ramallah, `Palestine`)

### 3. Noam Shalev (`@noam_s`) — Originally Haifa, `Israel` -> Living in Ramallah, `Palestine` (Swap `3 <-> 2`)
- **Age / Origin / Exchange Residence**: 17 · Origin: Haifa, `Israel` · Exchange Home: Tariq's family study beside Sitti Salma's terrace in Ramallah, `Palestine`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmQGBBGKNWB8JuDGtHsdchixtmWU5YZ7ihTXTV1LG6Swvk`
- **Primary `@Persona` DID**: `did:peer:4zQmf6Cm1fuYbecAj4XXnAgWmThzTDG5J7RFLuQKWZ5HVWkB`
- **Personas (Primary + 1 additional)**: `@Noam S.` (primary · `he` / `en` essays), `@Port Watch` (additional #1 · `journal8.online` curfew & sound log)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `1` (**Maya**); swapped bedrooms directly with `2` (**Tariq**).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Sitti Salma** (Tariq's grandmother hosting Noam in Ramallah, `Palestine`)
  - **Yael Shalev** (Noam's sister writing from Haifa, `Israel`)

### 4. Olena Kovalenko (`@olena_k`) — Originally Kharkiv, `Ukraine` -> Living in Gao, `Mali` (Swap `4 <-> 8`)
- **Age / Origin / Exchange Residence**: 16 · Origin: Kharkiv, `Ukraine` · Exchange Home: Moussa's family *ganda* courtyard room near the Niger River bend in Gao, `Mali`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmf2Z84zXemUfkHts1HmTe1gKQAt8jcuh3Z3vzsxRVxTTx`
- **Primary `@Persona` DID**: `did:peer:4zQmSZyMUUYGYXuLqDuY38F54Y7xWo3XZDjmtyBbuNVfdaLQ`
- **Personas (Primary + 1 additional)**: `@Olena K.` (primary · `uk` / `en` grid & blackout log), `@Siren Margin` (additional #1 · `"The Indelibles"` & `journal8.online` late-night fiction)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `1` (**Maya**); swapped bedrooms with `8` (**Moussa**); **co-architect of 2 all-8 groups** (Research & Fact Verification + Consensus Creation).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Mariam Maïga** (Moussa's older sister hosting Olena in Gao, `Mali`, tending the household solar battery ledger and neighborhood *grin* tea circle)
  - **Bohdan Kovalenko** (Olena's cousin repairing electrical transformers in Kharkiv, `Ukraine`)

### 5. Ilya Morozov (`@ilya_m`) — Originally Kazan, `Russia` -> Living in Chicago, `USA` (Swap `5 <-> 1`)
- **Age / Origin / Exchange Residence**: 17 · Origin: Kazan, `Russia` · Exchange Home: Maya's lakefront bedroom in Chicago, `USA`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmTN5jTqAW9RqmGurBkPzgWNVTHuayUqgwi7wNjaKawq3v`
- **Primary `@Persona` DID**: `did:peer:4zQmW1LL218YgmxRVrXaCskrCTvvtBmXa6mu1bK58TqqNaoq`
- **Personas (Primary only — 0 additional)**: `@Ilya M.` (`ru` / `en` screenplay scenes, Co-diary entries & transit notebooks)
- **ExoNovel Social / Exchange Chain**: Invited `6` (**Mei-Ling**), `7` (**Dara**), and `8` (**Moussa**) onto ExoNovel; received `"The Indelibles"` Student Exchange promotional email and invited `1` (**Maya**) into the `1 <-> 5` bedroom swap.
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Caleb Vance** (Maya's brother hosting Ilya in Chicago, `USA`)
  - **Marina Morozova** (Ilya's mother hosting Maya in Kazan, `Russia`)

### 6. Mei-Ling Chen (`@meiling_c`) — Originally Chengdu, `China` -> Living in Shiraz, `Iran` (Swap `6 <-> 7`)
- **Age / Origin / Exchange Residence**: 16 · Origin: Chengdu, `China` · Exchange Home: Dara's family courtyard upstairs room in Shiraz, `Iran`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmfLEDn6rLd6FGLbpRPK6NSA67kYGrXdzka3HSfZ56q1NU`
- **Primary `@Persona` DID**: `did:peer:4zQmNP64vBQEDke53BNg7a3gYibQz6fwvHYjrea8dHR8jTLN`
- **Personas (Primary only — 0 additional)**: `@Mei-Ling` (`zh-Hans` / `en` nonfiction, Co-diary entries & airspace dispatches)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `5` (**Ilya**); swapped bedrooms directly with `7` (**Dara**).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Parisa Shirazi** (Dara's older sister pharmacist hosting Mei-Ling in Shiraz, `Iran`)
  - **Uncle Chen** (Mei-Ling's supply-chain uncle hosting Dara in Chengdu, `China`)

### 7. Dara Shirazi (`@dara_s`) — Originally Shiraz, `Iran` -> Living in Chengdu, `China` (Swap `7 <-> 6`)
- **Age / Origin / Exchange Residence**: 17 · Origin: Shiraz, `Iran` · Exchange Home: Mei-Ling's loft beside Uncle Chen's tea warehouse in Chengdu, `China`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmV689cQKwjC6gTq2ATvn6dBH2Px8YqKXk8CMoiGdN8KSQ`
- **Primary `@Persona` DID**: `did:peer:4zQmNkMYLZxE6ew53kk6NBM8SoeaBEQGihtg7fpeqqy3kmjP`
- **Personas (Primary + 1 additional)**: `@Dara S.` (primary · `fa` / `en` poetry), `@Lantern Margin` (additional #1 · `journal8.online` midnight verse & Co-diary notes)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `5` (**Ilya**); swapped bedrooms directly with `6` (**Mei-Ling**).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Uncle Chen** (Mei-Ling's uncle hosting Dara in Chengdu, `China`)
  - **Parisa Shirazi** (Dara's sister hosting Mei-Ling in Shiraz, `Iran`)

### 8. Moussa Maïga (`@moussa_m`) — Originally Gao, `Mali` -> Living in Kharkiv, `Ukraine` (Swap `8 <-> 4`)
- **Age / Origin / Exchange Residence**: 17 · Origin: Gao, `Mali` · Exchange Home: Olena's insulated corner bedroom in Kharkiv, `Ukraine`
- **Owner DID (`did:peer:4`)**: `did:peer:4zQmUmjk42SWcPGiwuSzXvFxP2eBrKNZBmX7oz8Vesddjxeg`
- **Primary `@Persona` DID**: `did:peer:4zQmR9UFFti3QbEFW8sjjz1X9fL9ft9GqwVoG7RMmNchd99t`
- **Personas (Primary only — 0 additional)**: `@Moussa M.` (Songhay / `fr` / `en` Co-diary entries, solar-grid & Niger River memories)
- **ExoNovel Social / Exchange Chain**: Invited to ExoNovel by `5` (**Ilya**); swapped bedrooms directly with `4` (**Olena**).
- **Host-Household & Origin NPCs (strictly within the 8 countries)**:
  - **Bohdan Kovalenko** (Olena's cousin hosting Moussa in Kharkiv, `Ukraine`)
  - **Mariam Maïga** (Moussa's sister hosting Olena in Gao, `Mali`)

---

## 3. "The 2+2 Group Structure" & Willow-Ready P2P Architecture

To prevent wartime propaganda distortion without stalling publication behind single-member vetoes, **Olena (`4`, Ukrainian)** and **Tariq (`2`, Palestinian)** each organize **two collaborative groups containing all 8 teenagers** (`2 + 2 = 4` all-8 groups). Inside **every** one of those four groups, **6 members act as active `Collaborators`** and **exactly 2 members serve strictly as `Readers`**:

- **Group Architecture & Willow Portability**: Each `groups` and chat/scratchpad coordination row tracks deterministic `willow_namespace`, `willow_subspace`, `willow_path`, and `willow_timestamp_us` coordinates alongside PostgreSQL membership roles (`collaborator` vs. `reader`) so every group's discussions and drafts detach cleanly into encrypted `willow25` + `iroh` peer-to-peer sync rooms during blackouts.

### Olena's 2 Groups (All 8 Members Each)
1. **`Indelibles · Research Desk (Olena)`** (`group_kind='custom'`, purpose: **Fact Verification Against Propaganda**):
   - **Owner**: **Olena (`4`)**
   - **Active Collaborators (`6`)**: **Tariq (`2`)**, **Noam (`3`)**, **Olena (`4`)**, **Ilya (`5`)**, **Mei-Ling (`6`)**, **Moussa (`8`)**
   - **Readers Only (`2`)**: **Maya (`1`)**, **Dara (`7`)**
   - **Role**: Cross-checks news headlines, viral social media clips, and preserved local static snapshot copies tied to writers' accounts before any factual claim reaches consensus drafting.
2. **`journal8 · Consensus Desk (Olena)`** (`group_kind='custom'`, purpose: **Consensus Content Creation Aligned With Group 1, Zero Single-Member Veto**):
   - **Owner**: **Olena (`4`)**
   - **Active Collaborators (`6`)**: **Maya (`1`)**, **Tariq (`2`)**, **Noam (`3`)**, **Olena (`4`)**, **Dara (`7`)**, **Moussa (`8`)**
   - **Readers Only (`2`)**: **Ilya (`5`)**, **Mei-Ling (`6`)**
   - **Role**: Turns verified Research Desk findings into publishable `journal8.online` Co-diary dispatches by group consensus (no single participant can unilaterally veto verified text).

### Tariq's 2 Groups (All 8 Members Each)
3. **`Indelibles · Research Desk (Tariq)`** (`group_kind='custom'`, purpose: **Fact Verification Against Propaganda**):
   - **Owner**: **Tariq (`2`)**
   - **Active Collaborators (`6`)**: **Maya (`1`)**, **Tariq (`2`)**, **Noam (`3`)**, **Olena (`4`)**, **Ilya (`5`)**, **Dara (`7`)**
   - **Readers Only (`2`)**: **Mei-Ling (`6`)**, **Moussa (`8`)**
   - **Role**: Audits maritime, border, airspace, and municipal rumors against primary sources and writer-archived static snapshots.
4. **`journal8 · Consensus Desk (Tariq)`** (`group_kind='custom'`, purpose: **Consensus Content Creation Aligned With Group 3, Zero Single-Member Veto**):
   - **Owner**: **Tariq (`2`)**
   - **Active Collaborators (`6`)**: **Maya (`1`)**, **Tariq (`2`)**, **Noam (`3`)**, **Olena (`4`)**, **Mei-Ling (`6`)**, **Dara (`7`)**
   - **Readers Only (`2`)**: **Ilya (`5`)**, **Moussa (`8`)**
   - **Role**: Drafts front-page and regional dispatches around verified facts from Tariq's Research Desk with consensus sign-off (no single-member veto), ready for `Create Work` -> `journal8.online`.

---

## 4. Persistent World Context & Memory Log (AI Character Agent + PostgreSQL State)

Track cumulative household immersion, cited snapshot evidence, and group consensus across sessions:

| Memory ID | Actors & Swap Homes | Persistent Event / Shared Context | PostgreSQL / Willow Locus | Script Step |
| :--- | :--- | :--- | :--- | :--- |
| `MEM-001` | Ilya (`5`) -> Maya (`1`) | Ilya opens ExoNovel's `"The Indelibles"` promo email and invites Maya (`Kazan <-> Chicago`), uniting Circle A (`1->2,3,4`) and Circle B (`5->6,7,8`). | `notifications` + `invites` + `referrals` | Step 1 |
| `MEM-002` | Maya (`1`), `@Lakefront Dispatch`, `@Kazan Kitchen Notes` | During the 1-week Kazan immersion beside Marina, Maya sets `@Kazan Kitchen Notes` active (the cast's single `+2` extra-persona writer alongside 4×`+1` and 3×`0` primary-only accounts). | `user_personas` + `user_profiles.active_persona_did` | Step 2 |
| `MEM-003` | **Tariq (`2`)** -> `journal8 · Consensus Desk (Tariq)` (6 Collabs, **Ilya (`5`) & Moussa (`8`) as Readers**) | Maya, Tariq (`ar`), and Noam (`en`/`he`) co-edit the consensus front-page Co-diary entry inside Tariq's Consensus Desk while referencing a preserved news snapshot; exact timestamps and bilingual carets align live. | `groups` (`willow_*`) + `scratchpads` + `scratchpad_collaborators` + `scratchpad_updates` | Step 3 |
| `MEM-004` | **Olena (`4`)** -> `Indelibles · Research Desk (Olena)` (6 Collabs, **Maya (`1`) & Dara (`7`) as Readers**) | Olena (in Gao with Mariam Maïga) and Moussa (in Kharkiv with Bohdan) verify transformer/solar logs while Maya and Dara inspect read-only as the group's 2 `Readers` (`X-Expected-Did` + `NOBYPASSRLS`). | `groups` (`willow_*`) + `scratchpad_collaborators (role='reader')` | Step 4 |
| `MEM-005` | Mei-Ling (`6`), Dara (`7`) inside `journal8 · Consensus Desk (Tariq)` | Mei-Ling (in Shiraz with Parisa) and Dara (in Chengdu with Uncle Chen) graduate verified airspace & supply dispatches into `journal8.online` consensus nonfiction works and manage the all-8 group invite previews. | `works` + `work_collaborators` + `groups` | Step 5 |
| `MEM-006` | All 8 Cast & 8 Host Households (`journal8.online`) | Credential email stays editable for Dara while Google SSO locks Maya's email; Dear World cache and SSE survive every switch; AI character agents retain 1-week immersion, Co-diary promises, and writer-archived cited web snapshots. | `user_identities` + `device_sessions` + planned `source_snapshots` & `character_memory` | Step 6 |
