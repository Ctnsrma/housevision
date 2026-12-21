# Capstone-I demo script
A live walk from sign-up to a 3D house, about 8 minutes. It shows one idea: **the user describes a house, and a deterministic engine produces several designs that all obey the rules.**

## Before the demo
You need Docker Desktop running, Node 22 and Chrome or Edge. Do this the day before, because the first build downloads images:

    npm install
    docker compose -p housevision-demo --env-file infra/demo.env -f infra/docker-compose.yml --profile services up -d --build --wait

Once built, the same command starts everything in about 35 seconds. `infra/demo.env` uses uncommon ports, so it runs beside other software.

| Open in a tab | Address |
|---|---|
| Application | http://localhost:18080 |
| Email inbox (Mailpit) | http://localhost:18025 |

On the day:
1. Start the stack and wait for every line to say `Healthy`.
2. Walk through the script once with a different email address, on the laptop and projector you will use. Check that the 3D view turns smoothly.
3. Leave that rehearsal account signed out but available: it is the fallback.

## The walk

| # | Do | Point out |
|---|---|---|
| 1 | Click **Create an account**. Use any name, `owner@example.test` and a password of 10 or more characters. | The answer is the same whether or not the address is already registered, so nobody can probe for accounts. |
| 2 | In the inbox tab, open the email and its link. Then sign in. | An unverified user cannot create a project. |
| 3 | **New project** → `Sample Residence` → **Create**. | |
| 4 | Fill in: plot **30 × 50**, built-up area **9000**, floors **G + 1**, bedrooms **3**, bathrooms **2**, attached bathrooms **1**, budget **5000000**. Click **Save and mark complete**. | It is **refused**. Read the two messages: floor area ratio 6 against a maximum of 1.75, and 4500 sq ft per floor against 1008 sq ft buildable after setbacks. The engine decides this, not an AI model. |
| 5 | Change the built-up area to **1600** and save again. Click **Save site**. | Each save is a new version; earlier ones are kept. |
| 6 | **Designs** tab → **Generate designs**. | It takes about 2 seconds. The job goes through a queue to a separate worker, so the site stays responsive. |
| 7 | Compare the options. | Usually five, each scored on budget, space and light. They differ in layout, not only in size. The "placeholder values" note is deliberate; see the questions below. |
| 8 | Click **Select this design**, then **View**. | The plan shows rooms, doors, windows and the road side. "Passes every hard rule" comes from the engine. |
| 9 | Open the **3D** tab. Drag to orbit, then try **Rear** and **Top**. | The 3D model is built from the same layout document as the plan. |
| 10 | **Section across**, then move the slider. Untick **Floor 1** and **Roof**. | You can look inside the house. If a cut lands inside a wall it looks grainy; move the slider a little. |

![The engine refusing an impossible requirement](img/requirements-refused.png)
![Generated options](img/options.png)
![3D view](img/design-3d.png)
![Section across](img/section.png)

**Optional, 10 seconds:** `npm run eval -w @housevision/design-engine -- 3` generates 21 sets of designs live and prints how many were invalid.

## Likely questions
- **Where is the AI?** The generator is an evolutionary search (NSGA-II). Reading requirements in plain language and an assistant come in Increment 4. By design, AI will suggest and explain, and never decide validity.
- **Are these the real building rules?** No. The setbacks, area limits and minimum room sizes are placeholders, and the screen says so. They are stored as versioned data, so real bye-laws can replace them without code changes.
- **Can someone build from this?** No. It is an early design aid. Wall thicknesses and heights are typical values, and structural advice is advisory.
- **Is the result random?** The search uses a seed, stored with each run. The same input and seed give the same designs.
- **Can I edit a design or see its cost?** Not in the interface yet; both are Increment 2.
- **Why so many services for one app?** Generation is heavy and bursty, so it runs apart from the rest. Each service owns its data. See ADR-001.

## If something goes wrong
| Problem | Do this |
|---|---|
| A service is not `Healthy` | Run the start command again; it only starts what is missing. |
| No email arrives | Refresh the inbox. Otherwise use the rehearsal account. |
| Sign-in is refused repeatedly | There is a limit of 5 attempts a minute per account. Wait a minute. |
| The 3D tab shows the plan instead | The browser has no WebGL 2. Turn on hardware acceleration, or use another browser. |
| Nothing works | Present from the four screenshots above. |

## Afterwards
Stop the stack and keep its data:

    docker compose -p housevision-demo --env-file infra/demo.env -f infra/docker-compose.yml --profile services stop

To start again from empty, use `down -v` in place of `stop`. This permanently deletes the demo's accounts and projects.
