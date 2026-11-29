# Voice options for Ebb

For Leo. Research first, then three directions to choose from. Nothing in the repo has been changed. Every Ebb fact in the samples comes from README.md, AUDIT.md, AI_USAGE.md, E2E.md, PLAN.md §1 or deployments/attack-latest.json. The one exception is the decay table in direction 3, which I computed from the SPEC formula using order A's parameters. That is marked where it appears.

---

## Why the second README still read as AI

It is worth being exact about this, because swapping out more words won't fix it.

The current README has no em dashes, no bold and no hype. What gives it away is the order of things. It opens with a definition paragraph, then an "Evidence" heading, then a 16-row table, then three paragraphs of supporting numbers, then "Run it", "How it works", "Limitations" and "Credits". That is the outline a model produces when asked to write a good README. A human writer would have told you something they couldn't help telling you. In this README the most interesting fact (the first deployment failed, and the review that caught it is why it now passes) is paragraph four under the table, in the same flat register as the gas note. Every claim gets the same weight. Nobody in it is a person: "we" appears, but no one wants anything, is surprised or is wrong. There is no joke, no aside, and the admissions are filed like line items.

That matches what the research says:

- Wikipedia's editors keep a field guide, "Signs of AI writing", and much of it is about structure rather than vocabulary: rigid outlines, the rule of three, "not X but Y" parallelisms that correct a misconception nobody held, closing sections that sum up challenges and future prospects, vague attributions, and a habit of inflating the significance of whatever the text is about. Notably, they moved em-dash overuse into "historical indicators" because the models changed. Removing word-level tells chases a moving target. https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing
- Reinhart, Markey, Laudenbach et al., "Do LLMs write like humans? Variation in grammatical and rhetorical styles", PNAS, Feb 2025. They used Biber's feature set on parallel human and LLM corpora. Instruction-tuned models use present participial clauses far more than people do, and nominalizations at about 1.5 to 2 times the human rate. They also vary less in style, and the gap is wider for instruction-tuned models than for base models. So a model writes the same dense, noun-heavy register whatever the occasion. The README is that register. https://arxiv.org/abs/2410.16107 (CMU write-up: https://www.cmu.edu/news/stories/archives/2025/february/is-it-human-or-is-it-ai)
- Doshi and Hauser, Science Advances, July 2024. AI-assisted short stories were rated better one by one but were more similar to each other. Any single page can be fine while the collection is homogeneous. A judge reading 40 submissions is reading the collection. https://pubmed.ncbi.nlm.nih.gov/38996021/
- Ted Chiang, "Why A.I. Isn't Going to Make Art", New Yorker, Aug 2024. His argument is that writing is a long series of choices, and a model fills them in with the average. You can test a page for this: point to a sentence and ask who chose it and why. https://www.newyorker.com/culture/the-weekend-essay/why-ai-isnt-going-to-make-art
- Burstiness, meaning variation in sentence length, is real but weak. Tarım and Onan measure it as the coefficient of variation and find a difference (https://arxiv.org/abs/2507.10475). The Counter Turing Test paper shows it is brittle (https://arxiv.org/abs/2310.05030), and a 2026 paper found it misclassifies some human writers (https://arxiv.org/abs/2607.14729). Don't try to game sentence length. Uneven rhythm follows from having something specific to say, and it doesn't work the other way round.

My conclusion: the fix is a form with a reason to exist, and a narrator with a stake. You can't get there by editing the outline.

---

## Reference notes

These are rough notes, roughly grouped. For each one: what it does, and what to take from it.

samczsun, "Two Rights Might Make A Wrong" (Aug 2021, also on Paradigm). This is the MISO Dutch auction rescue, with about 109k ETH at risk, so it's close to home: a Dutch auction and a security story. It's first person, and the section headings are clock times (9:42 AM, 10:13 AM, ...), running from Encounter and Discovery through Disclosure and Rescue to Reflection. The bug (msg.value reused across delegatecall in a batch helper) is explained at the moment he understood it, not in a "background" section first. Two lessons at the end, then thanks. To take: timestamps as structure, and explaining each mechanism at the point it matters. https://samczsun.com/two-rights-might-make-a-wrong/

Dan Robinson and Georgios Konstantopoulos, "Ethereum is a Dark Forest" (Aug 2020). It opens by calling itself a horror story. A concrete scene (a Discord question about stuck tokens) comes before any theory. They borrow the frame from Liu Cixin, so a whole economic idea (the mempool is watched by predators) arrives as one image. Code shows up only once you know what it's for. They failed, and the failure is the point. Self-deprecating ("professional DeFi thought leader"). To take: one governing metaphor, and failure told straight. https://www.paradigm.xyz/2021/08/ethereum-is-a-dark-forest (Paradigm's URL path says 2021; the post itself is dated August 2020)

rekt.news. A house style of short, skeptical, punchy sentences. Each post opens with the one-line incident and closes on a question that reframes it. It is clear about what's confirmed and what isn't, and a public leaderboard ranks losses. To take: crypto readers already know the genre of the on-chain incident write-up. Ebb can write the inverse of one, an incident where the number at the end is zero. https://rekt.news/ (leaderboard: https://rekt.news/leaderboard)

Cloudflare, "Details of the Cloudflare outage on July 2, 2019" (John Graham-Cumming). It opens with a personal story about being on the receiving end of a Cloudflare mistake as a small customer years before, then a UTC timeline (13:42 deploy, 14:07 global kill, 14:52 re-enabled), then eleven contributing factors rather than one root cause. The regex backtracking is explained in an appendix with step counts, so the main text stays readable and the depth is there for anyone who wants it. He says plainly that they were ashamed. To take: a timeline up front with the mechanism in the appendix, and an admission said once, plainly. https://blog.cloudflare.com/details-of-the-cloudflare-outage-on-july-2-2019/

Google SRE book, example postmortem (Shakespeare search, incident #465). A fixed header (date, authors, status, summary, impact, root cause, trigger, detection), a UTC timeline that reads "like a screenplay", and three short lessons: what went well, what went wrong, where we got lucky. To take: engineers recognise this form instantly, and it puts the admission ("what went wrong") into a slot built for it, so it doesn't sound like confession. https://sre.google/sre-book/example-postmortem/

Fly.io, "Reliability: It's Not Great" (Kurt Mackey, community forum, Mar 2023). The founder writes to customers that four months were bad, names the mistakes (shipping "unmanaged Postgres" under a name that implied it was managed, blog posts more confident than the platform), and goes through each subsystem with what broke, what's done and what's left. It's informal, mildly profane and tired. To take: the title alone does more than any amount of polish. If you say the bad thing in the heading, everything after it is believed. https://community.fly.io/t/reliability-its-not-great/11253

Feynman, "Personal observations on the reliability of the Shuttle", Rogers Commission Appendix F (1986). The title is "personal observations", not "findings". Its core is a numerical disagreement: engineers estimated failure at around 1 in 100, management at 1 in 100,000. It ends on the line that reality must take precedence over public relations. To take: a single number that people disagree about can carry a whole document. For Ebb that number is 14/16 becoming 16/16. https://www.nasa.gov/history/rogersrep/v2appf.htm

Apollo Lunar Surface Journal (Eric M. Jones et al.). A corrected transcript of everything said between the surface crews and Houston, with commentary from the editor and ten of the twelve moonwalkers woven in. It is the canonical annotated transcript. To take: raw logs plus marginal commentary is a form people trust because the log can't be edited to flatter. Ebb has a raw log: `pnpm --filter ebb-scripts attack` output and attack-latest.json. https://apollojournals.org/alsj/

Julia Evans. The zines are one idea per page, hand-drawn and question-led (https://wizardzines.com/comics). Her post "Blog about what you've struggled with" (May 2021) says to be specific about the exact thing that was hard and to write while it's fresh. To take: the struggle is the content. For Ebb that's ecrecover returning address(0) with no revert, which is a weird, specific, real thing. https://jvns.ca/blog/2021/05/24/blog-about-what-you-ve-struggled-with/

James Mickens, "The Night Watch" (;login:, Nov 2013). A systems researcher writing about how much worse systems people have it than everyone else, with absurd escalation and real technical content underneath. To take: security writing can be very funny without being any less correct. I'm not suggesting Ebb write like Mickens. It's proof that the genre allows a person in it. https://www.usenix.org/publications/login-logout/november-2013-login-logout/night-watch

Matt Levine, Money Stuff. A deadpan explainer whose footnotes argue with the main text or make the joke the main text is too polite to make. It's full of hypothetical dialogues ("you call the bank and say..."). To take: footnotes as a second voice. A README can carry a sober main line and a drier aside. Profile notes: https://en.wikipedia.org/wiki/Matt_Levine_(columnist), https://www.harvardmagazine.com/2025/07/harvard-bloomberg-column-matt-levine

Vitalik Buterin, "Proof of Stake FAQ" (Dec 2017). The questions are a skeptic's objections ("nothing at stake", "isn't this just as wasteful"), and each answer gives up some ground first, then shows a mechanism or a small worked example, then says what is still unsolved. To take: FAQ-as-argument. Ebb's Limitations section is already halfway there. https://vitalik.eth.limo/general/2017/12/31/pos_faq.html

Tailscale, "How NAT Traversal Works" (David Anderson, Aug 2020). It starts by admitting the previous post glossed over this. Each section adds one obstacle and one fix, with playful headers and a "have you considered giving up?" section. It ends on a checklist. To take: building up one obstacle at a time, which is how the Ebb drill is actually shaped (each attack is the obvious next thing to try). https://tailscale.com/blog/how-nat-traversal-works

Bartosz Ciechanowski, "Mechanical Watch" (2022). He builds a watch from the mainspring up, and the reader moves sliders on 100+ interactive figures. To take: let the reader play with the mechanism. Ebb already has a decay chart and an Attack console in the app, so the README could point at them as the explainer rather than describe them. https://ciechanow.ski/mechanical-watch/

SQLite, "Appropriate Uses For SQLite". It defines itself by what it doesn't compete with (client/server databases; it competes with fopen()). There's a section on when to use something else, and it ends in a checklist of verdicts. To take: one reframing sentence, and the confidence to tell some readers to go elsewhere. https://sqlite.org/whentouse.html

htmx README. A lowercase tagline, then the motivation as four "why only..." questions, a one-button quick start right after, a "no time? then become a sponsor" line, and a haiku at the end. To take: a short README can still have a personality if one or two lines are clearly someone's choice. https://github.com/bigskysoftware/htmx (essays, including "grug brained developer": https://htmx.org/essays/ and https://grugbrain.dev/)

Bun 1.0 launch post. Install command before any argument, then each section titled "Bun is a ..." with a snippet and a linked benchmark. To take: commands come before claims. Judges need "how to run it" within the first screen. https://bun.sh/blog/bun-v1.0

Charm's gum README. A tagline, an animated terminal demo, and a runnable `gum choose` before the install section. To take: the demo is the pitch. https://github.com/charmbracelet/gum

NOAA tide predictions (e.g. San Francisco, station 9414290). Columns for date, day, time, predicted height and H/L, all relative to a named datum (MLLW, mean lower low water). There's one short disclaimer that predictions are based on the latest information available. To take: a table with a stated datum and a legend says a lot in very little space, and the datum idea maps exactly onto the maker's floor. https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=9414290

Hackathon winners. I looked and found little worth copying. Most winning write-ups are Devpost-template "Inspiration / What it does / How we built it" or sponsor recaps, which is part of why a distinctive form stands out. One counterexample is Ore (Grand Champion, Solana Renaissance, May 2024, $50k). Its README is almost nothing: a tagline ("Hard Money for the Digital Age") and a list of instructions and state accounts, and the project's story ("a digital currency everyone can mine") lived in its creator's own voice elsewhere. To take: winners aren't winning on README polish, and judges reward a single clear idea. https://github.com/regolith-labs/ore, https://blog.colosseum.org/announcing-the-winners-of-the-solana-renaissance-hackathon/, https://blockworks.co/news/ore-wins-50k-solana-hackathon. Also seen, but not read in full: "How We Won ETHGlobal with a Project Called Shawarma Orchestrate", which opens with a personal scene at a ZK lecture in Skopje. https://hashnode.com/posts/how-we-won-ethglobal-with-a-project-called-shawarma-orchestrate/69eb4b031e45c4e0dacf2923

---

## Direction 1: The drill report

Rationale. Ebb's best asset is an event: on 2026-11-28 at 23:33 UTC an attacker holding the victim's key tried 16 things on a live chain and moved nothing, and six minutes earlier the same attacker had done better against the old contracts. Incident reports are the one technical genre engineers read for pleasure, and crypto judges have read a hundred rekt posts that end in nine figures. This is the same genre with the sign flipped. It borrows samczsun's clock-time structure and Cloudflare's timeline-then-appendix split. From the SRE postmortem it takes the fixed header and the "what went wrong" slot, which lets M-1 be stated flatly rather than confessed. Most of all, the form explains the design through what blocked each move, which is how the security argument actually works. You don't need a section called "How it works" if every refusal says why. The narrator is the operator of the drill: dry, exact and a little pleased.

README opening (≈290 words):

```markdown
# Ebb

Drill report, not a real incident. QoreChain testnet `qorechain-diana`, 2026-11-28, 23:33 UTC. Status: closed. Tokens moved: 0.

To watch it without a wallet: `VITE_EBB_MOCK=1 pnpm --filter web dev`, then open the Attack console. Full setup is under [Run it](#run-it).

What was at stake. Ebb is a Dutch-auction intents exchange. The maker never sends the trade; a solver sends it later, carrying a signature the maker made earlier, so that signature is the maker's whole authority. In Ebb it is ML-DSA-87, checked on chain by the `pqcVerify` precompile. The maker's funds wait in the settlement contract, because in a wallet a stolen ECDSA key would simply call `transfer`.

The attacker. Holds the victim's secp256k1 private key, which is what Q-Day hands out, and a second stolen key belonging to a solver. The victim has left an unscoped EVM window open. That is the worst case we could arrange.

Log, attacker's side. Every line after the first is a mined, reverted transaction; hashes are in the table below.

    1   open a fresh EVM window with the stolen key ... refused at admission, code 20. With the attacker's own ML-DSA key: code 21. No tx, no fee.
    2   withdraw with a 65-byte ECDSA signature ....... BadSignatureLength()
    4   withdraw, signed by the attacker's own registered ML-DSA key ... BadPqcSignature(). The contract asks the chain for the victim's key, not the caller's.
    7   keep the victim's real signature, lower the floor ... BadPqcSignature(). The floor is inside the signed hash.
    14  skip Ebb, call transferFrom on the token ...... InsufficientAllowance(). The settlement approves nobody.
    16  ...
    result: 16 refused, 0 tokens moved, victim state unchanged.

What went wrong first. At 23:27 the same drill ran against our first deployment and scored 14 of 16. Ebb would credit a balance to an address with no PQC key, and on QoreChain whoever registers that address first owns it. An internal review found it (M-1); the fix is `45c4b5b`. The cost is real: proceeds can no longer go to a fresh cold wallet.
```

Video opening (≈55 words, spoken over the Attack console starting cold):

> Twenty-three thirty-three UTC, QoreChain testnet. The attacker has the victim's private key, and the victim's window is open. Sixteen attempts on the money. Withdraw: refused. Forge an order: refused. Change the price: refused. Six minutes earlier, against our first contracts, it was fourteen out of sixteen. This is Ebb, and how we got to zero.

Tagline: `Sixteen tries with a stolen key. Nothing moved.` (47 chars)

Risks. The big one is a skimming judge thinking Ebb was actually breached. That's why "Drill report, not a real incident" and "Tokens moved: 0" go in the first line, before any style. Second, an incident report can bury the "what is this" answer. The "What was at stake" paragraph has to sit above the log, and it has to stay three sentences. Third, rekt pastiche (clever closing questions, "who is still listening?") would feel borrowed. Keep the operator's voice flat and let the numbers be the drama. Don't invent per-attempt timestamps: we only have the run times (23:27:57 and 23:33:47 UTC), so the log is numbered, not clocked. The full 16-row table with tx links stays, just below this opening. And the run command sits in line three, so judges scoring docs find it before they've scrolled.

---

## Direction 2: Field notes

Rationale. This is the human version, written by Leo in first person, as notes kept while building. It borrows from Feynman's "personal observations" (a title that admits it's one person's view), from Fly.io's willingness to put the bad news in the heading, and from Julia Evans's rule that the specific struggle is the content. The Apollo Lunar Surface Journal suggests the structure: dated entries with the raw facts, and commentary written after the fact sitting next to them. The dead ends stay in: the ecrecover discovery, the B-1 cancel bug the agents left in on purpose, M-1, the "rotation is a cancel-all" claim that turned out to be false, and the "AI slop" verdict. This direction makes the AI collaboration a strength. A judge who knows it was built with agents will trust a builder who shows where the agents were wrong and who caught it. The voice is plain, a bit wry, and willing to say "fine".

Before using it, Leo has to agree that every "I" is true. Leo decided and directed, and the agents wrote the code; the sample is written to say so. Entry headings are by topic, not by day, because I couldn't confirm which day each thing happened. Add dates from `git log` if you want them.

README opening (≈300 words):

```markdown
# Ebb: notes from building post-quantum intents on QoreChain

I'm Leo. I built Ebb in about four days for Build Before Q-Day, by directing Claude Code agents: they wrote most of the code, I made the calls. These are my notes, cleaned up but with the wrong turns left in. If you only want to run it: `VITE_EBB_MOCK=1 pnpm --filter web dev`, and the full setup is [here](#run-it).

The starting idea. Intents, where you sign an order and a solver sends it, are the cleanest way to trade without holding gas. They're also the worst case on Q-Day, because the signature is your entire authority over the funds. So the signature should be ML-DSA-87, checked on chain by QoreChain's `pqcVerify`.

The spike that settled it (R8). The usual version doesn't work here anyway. Since chain v3.2.8, `ecrecover` on a signature from a PQC-registered account returns `address(0)`, without reverting, unless that account's own EVM window is open and admits the contract. A relayed EIP-712 order from a post-quantum maker recovers to nobody. Fine: no ECDSA in the order path at all.

Where the money sits. In the settlement contract. In a wallet, a stolen ECDSA key just calls `transfer` and never touches the order book.

First drill, 23:27 UTC. An attacker with the victim's key tried 16 things against our testnet contracts. 14 were refused. The other two were the same mistake: we'd credit a balance to an address with no PQC key, and on QoreChain whoever registers that address first owns it. None of the agents' tests tried that. The reviewer agent did (M-1).

Second drill, 23:33 UTC. Fix `45c4b5b`, redeployed, same attacker: 16 of 16 refused, 0 tokens moved.

Something else the reviewer caught. We'd written that rotating your key cancels all your orders. It doesn't. Rotate back and they revive. `bumpEpoch` is the real cancel-all.
```

Video opening (≈52 words, Leo on camera or voice over the R8 note, then the explorer):

> On QoreChain, ecrecover returns address zero for a post-quantum account, unless that account keeps a window open. So the normal way to build intents doesn't work there. Fine. We made the order signature ML-DSA-87 and put the funds where a stolen key can't reach. The first test run let two attacks through.

Tagline: `ecrecover said nobody signed it. So we stopped asking ecrecover.` (64 chars)

Risks. Diaries are slow. A judge with fifteen minutes wants what it is, whether it works and how to run it, and they get all three only if the first entry carries them, which is why the run command is in the opening paragraph. First person is risky if it's not really Leo's voice. If Leo doesn't read it aloud and recognise himself, it's a costume, and judges can smell that faster than they can smell AI. Ending the video opener on "let two attacks through" is a deliberate cliffhanger, but the next line has to be the 16/16 result within five seconds. "Fine." works once; a second time it's a tic. Keep the reference material (tables, addresses, gas) below the notes in a normal reference section. The notes only need to cover the first screen or two.

---

## Direction 3: Tables

Rationale. The name is a tide word, so use the tide almanac's form: terse, tabular, a stated datum, a legend, readings instead of prose. NOAA's predictions page shows how much a table says when it names its reference level, and an auction's floor is exactly a datum: everything is measured above it, and it's where the water stops falling. SQLite's verdict checklist and its one reframing sentence show that a terse document can still have opinions. htmx and Ore show that a short README with one or two chosen lines reads as more human than a long neutral one. Bun shows commands before claims. Of the three this form is the most original and has the least prose. The voice is in what's chosen for the tables and in a few notices written like notices to mariners.

The prediction table uses order A from the E2E run (1 qETH, 3,400 to 3,000 qUSD over 90 s, filled after about 50 s, per E2E.md). I computed the values with the SPEC formula `start − floor((start − end)·t / (end − start time))`, so they're predictions, not receipts, and the sample says so.

README opening (≈250 words):

```markdown
# Ebb

Tables for `qorechain-diana` (EVM chain 9800). Station: `EbbSettlement` `0x0c2de79f…5955`.

Ebb is a Dutch-auction intents exchange. A maker signs an order once, with ML-DSA-87. The price falls from start to floor. The first solver whose margin clears fills it. The chain checks the signature with `pqcVerify`, and the funds wait in the settlement contract, so a stolen ECDSA key has no `transfer` to call.

Run the tables yourself: `VITE_EBB_MOCK=1 pnpm --filter web dev` (no wallet, no chain). Full setup: [Run it](#run-it).

Predictions. Order A, end-to-end run: sell 1 qETH. Datum: the maker's floor, 3,000 qUSD.

    t (s)   owed (qUSD)
       0      3,400    H   start
      30      3,267
      45      3,200
      50     ≈3,178    ◆   filled, about 50 s in
      60      3,134
      90      3,000    L   floor, held until deadline
    computed from the SPEC formula; every rounding favours the maker

Readings. 2026-11-28, 23:33 UTC. Attacker holds the victim's ECDSA key; victim's window open.

    attempts 16    refused 16    tokens moved 0    victim state unchanged
    previous reading, 23:27 UTC, first deployment: 14 of 16 (see Notice M-1)

Legend. H start · L floor · ◆ fill · ✕ refused

Notices to solvers and makers
- Funds still in your wallet are not covered. Keep trading funds deposited.
- M-1 (fixed, `45c4b5b`): every credited address must hold a proven PQC key. Proceeds can't go to a fresh cold wallet.
- Rotating your key suspends orders; it does not cancel them. `bumpEpoch` does.
- Mainnet: PQC precompiles inactive. Every path fails closed.
```

Video opening (≈50 words, over the Trade screen's decay chart, numbers ticking):

> Ebb. A price that falls on a schedule. Three thousand four hundred at the start. Three thousand at the floor. Ninety seconds between. A solver took it at about fifty. The signature on the order is ML-DSA-87. Sixteen attacks against it with a stolen key. Tokens moved: none.

Tagline: `Start high, settle at the floor. Signed in ML-DSA-87 the whole way down.` (72 chars)

Risks. This is the most likely of the three to read as a gimmick, because a tide-table costume on a DEX is a joke you get once. It's credible only if the tables really are the clearest way to show the facts. They are for decay and for the drill. They aren't for the threat model, so don't push the metaphor into ARCHITECTURE.md or the Limitations prose. "Station", "datum" and "notices" are three borrowed words; a fourth ("high water", "spring tide") tips it into cute. Code blocks with Unicode markers (◆, ✕) can render unevenly and are unreadable to screen readers, so keep the 16-row markdown table with tx links underneath as the accessible version. It also gives the least sense of a person, so it needs the AI_USAGE "what went wrong" story linked from the first screen to carry the human side.

---

## Recommendation

I'd go with direction 1, the drill report, and borrow one piece from each of the others.

Here's why. The drill is the one thing Ebb has that other entries in the track almost certainly don't: a live, reproducible attack with a before (14/16) and an after (16/16), on a chain where it's verifiable. The incident form puts that first without needing an "Evidence" heading, and it explains the contract through refusals, which is a more convincing account of the design than any diagram. It's a genre judges already know how to read, so it costs them nothing. And it handles the AI-slop problem at the level of structure: a template README never opens with a failed first run, and this one does, in its fourth paragraph and in its video opener.

What to borrow. Put direction 3's six-row prediction table, with its datum line, into the existing "The auction" section. It's better than the ASCII curve and it's where the name earns its keep. Use direction 2's voice for AI_USAGE.md, which already has a "What went wrong" section and should be in Leo's first person: the ecrecover note, M-1 found by the reviewer agent, the false rotation claim, and "AI slop" said by the person who said it. That gives the submission a person without making judges read a diary to find the run command.

Before choosing, read each opening aloud. Direction 2 especially: if it doesn't sound like you, drop it, whatever I think of it.
