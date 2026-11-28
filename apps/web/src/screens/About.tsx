import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

function Node({ title, sub, tone = "line", children }: { title: string; sub: string; tone?: "moon" | "tide" | "line" | "ok"; children?: ReactNode }) {
  const border = tone === "moon" ? "border-moon/50" : tone === "tide" ? "border-tide/50" : tone === "ok" ? "border-ok/45" : "border-line-strong";
  return (
    <div className={`rounded-xl border bg-deep/95 px-4 py-3 ${border}`}>
      <p className="text-[14.5px] font-semibold text-foam">{title}</p>
      <p className="text-[12.5px] text-mist">{sub}</p>
      {children}
    </div>
  );
}

function Edge({ label, step }: { label: string; step: number }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 px-1 py-2 text-center">
      <span className="num grid size-5 place-items-center rounded-full bg-moon text-[11px] font-bold text-moon-ink">{step}</span>
      <ArrowRight className="size-4 rotate-90 text-haze md:rotate-0" aria-hidden />
      <span className="max-w-[150px] text-[11.5px] leading-tight text-mist">{label}</span>
    </div>
  );
}

const WHY: { title: string; body: ReactNode }[] = [
  {
    title: "Every exit needs a post-quantum signature",
    body: (
      <>
        A fill inside the signed curve, a withdrawal, a cancel, an epoch bump: each is checked on chain by <code className="hash text-foam">pqcVerify</code>{" "}
        against the key <code className="hash text-foam">pqcKeyStatus</code> reports in that block. A stolen ECDSA key can deposit more, and that's all.
      </>
    ),
  },
  {
    title: "Classical intents break on QoreChain anyway",
    body: (
      <>
        Since v3.2.8, <code className="hash text-foam">ecrecover</code> of a signature from a PQC-registered account only succeeds while that signer's own
        window admits the verifying contract. EIP-712 intents would force every maker to keep a window open. ML-DSA intents need none.
      </>
    ),
  },
  {
    title: "Price discovery, not a fixed limit",
    body: "The price starts generous and decays to your floor. Solvers compete on when to fill, so you get the best price the market will bear at that moment.",
  },
  {
    title: "Verify once, fill many times",
    body: (
      <>
        The first fill verifies the 4,627-byte signature and caches <code className="hash text-foam">keccak256(pubkey)</code>. Later partial fills skip the
        ~90k-gas verify. Rotating your key makes the cache stop matching; raising your epoch is the permanent cancel-all.
      </>
    ),
  },
  {
    title: "Nothing to replay",
    body: "Every message binds chain id 9800, the settlement address and qorechain-diana, and each action has its own header line. Order identity is the hash, never the signature bytes.",
  },
  {
    title: "No secret touches the page",
    body: "QoreX shows the whole message and signs it with your registered ML-DSA-87 key. The relay can delay an order but can't forge or change it.",
  },
];

export function AboutScreen() {
  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-8">
      <section aria-labelledby="flow-h">
        <h1 id="flow-h" className="text-[28px] font-bold tracking-[-0.03em]">
          How an order moves
        </h1>
        <p className="mt-1 max-w-[70ch] text-[14.5px] text-mist">
          You sign once. Solvers do the rest, from their own contract-scoped windows. The settlement contract checks your post-quantum signature
          itself; it trusts nobody in between.
        </p>
        <div className="panel mt-5 p-5">
          <div className="grid items-stretch gap-2 md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1.2fr]">
            <Node title="Maker" sub="QoreX, coin-60 account" tone="moon">
              <p className="hash mt-2 text-[11.5px] text-haze">deposit once (ECDSA tx)</p>
            </Node>
            <Edge step={1} label="signArbitrary · ML-DSA-87 over the order hash" />
            <Node title="Relay" sub="Order book, SSE">
              <p className="mt-2 text-[11.5px] text-haze">verifies off chain first; can censor, can't forge</p>
            </Node>
            <Edge step={2} label="orders stream to solvers" />
            <Node title="Solver" sub="Watches MiniAMM vs. the curve" tone="tide">
              <p className="mt-2 text-[11.5px] text-haze">window: allowed_targets = [Settlement]</p>
            </Node>
            <Edge step={3} label="fill(order, sig) when the price crosses" />
            <Node title="EbbSettlement" sub="No owner, no admin, no upgrades" tone="ok">
              <ul className="hash mt-2 space-y-0.5 text-[11.5px] text-mist">
                <li>
                  <span className="text-haze">0x…0a02</span> pqcKeyStatus(maker)
                </li>
                <li>
                  <span className="text-haze">0x…0a01</span> pqcVerify(pk, sig, msg)
                </li>
                <li className="text-haze">credit maker · pay solver</li>
              </ul>
            </Node>
          </div>
          <div className="mt-4 grid gap-3 border-t border-line pt-4 text-[13px] text-mist md:grid-cols-3">
            <p>
              <span className="font-semibold text-foam">Cancel</span> any set of orders with one signature, relayed by anyone.
            </p>
            <p>
              <span className="font-semibold text-foam">Cancel all</span> by raising your epoch with one signature.
            </p>
            <p>
              <span className="font-semibold text-foam">Withdraw</span> with a signed message the relay submits for you.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="why-h">
        <h2 id="why-h" className="text-[22px] font-bold tracking-[-0.025em]">
          Why post-quantum intents
        </h2>
        <div className="mt-4 grid gap-px overflow-hidden rounded-[var(--radius-panel)] border border-line bg-line md:grid-cols-2 lg:grid-cols-3">
          {WHY.map((w) => (
            <article key={w.title} className="bg-deep px-5 py-4">
              <h3 className="text-[15px] font-semibold text-foam">{w.title}</h3>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-mist">{w.body}</p>
            </article>
          ))}
        </div>
        <p className="mt-4 text-[13px] text-haze">
          Honest limits: tokens still sitting in your EOA are exposed to a stolen ECDSA key; the relay can go down; solvers pick the moment that suits
          them, bounded by your floor. Test tokens and the AMM are demo-only.
        </p>
      </section>
    </div>
  );
}
