import type { ReactNode } from "react";
import { CoverPayout, HedgeLp, LadderFear, MarginLiq, PerpPnl, ProbMarket, SettleWindow, VolCone, WalletFlow } from "./widgets";
import { NETWORK_LABEL } from "@/lib/config";

// The tutorial course: units → lessons → steps. Every fact matches the live product:
// contract = $0.01 per FEAR30 point, IM 33.34% (3×), MM 20%, taker fee 0.1%, cover pays $1,
// posted Pyth update 0–2 s after expiry, push feed 0–60 s, anyone can settle.

export type Step =
  | { type: "learn"; title: string; body: ReactNode; widget?: ReactNode; tip: string }
  | { type: "mc"; prompt: string; options: string[]; answer: number; explain: string }
  | { type: "tf"; statement: string; answer: boolean; explain: string }
  | { type: "fill"; before: string; after: string; options: string[]; answer: number; explain: string }
  | { type: "match"; prompt: string; pairs: [string, string][] }
  | { type: "order"; prompt: string; items: string[]; explain: string };

export type Lesson = { id: string; title: string; icon: "wave" | "dice" | "ladder" | "shield" | "chart" | "gauge" | "umbrella" | "drop" | "key"; steps: Step[]; link?: { href: string; label: string } };
export type Unit = { n: number; title: string; blurb: string; lessons: Lesson[] };

const B = ({ children }: { children: ReactNode }) => <b className="font-semibold text-bone">{children}</b>;

export const COURSE: Unit[] = [
  {
    n: 1,
    title: "Volatility basics",
    blurb: "What fear looks like in numbers",
    lessons: [
      {
        id: "volatility",
        title: "What is volatility?",
        icon: "wave",
        steps: [
          {
            type: "learn",
            title: "Volatility = how far a price moves",
            body: (
              <>
                It&apos;s quoted per year. At <B>80% volatility</B>, SOL&apos;s typical move is about 80% a year, <B>23% a month</B> and <B>4% a day</B>. It says nothing about direction, only how wide the range is.
              </>
            ),
            widget: <VolCone />,
            tip: "Drag the slider and watch the cone widen!",
          },
          { type: "tf", statement: "High volatility means SOL is going to go up.", answer: false, explain: "Volatility tells you how far a price may move, not which way." },
          { type: "fill", before: "At 80% volatility, SOL's typical 30-day move is about", after: ".", options: ["±2%", "±23%", "±80%"], answer: 1, explain: "80% × √(30/365) ≈ 80% × 0.29 ≈ 23%." },
          {
            type: "match",
            prompt: "Match each period to its rule of thumb",
            pairs: [
              ["Daily move", "vol ÷ 19"],
              ["30-day move", "vol × 0.29"],
              ["Yearly move", "vol × 1"],
              ["Higher volatility", "wider range"],
            ],
          },
          { type: "mc", prompt: "Which market expects bigger moves?", options: ["FEAR30 at 40", "FEAR30 at 120", "They expect the same"], answer: 1, explain: "A higher reading means a wider range of expected outcomes." },
        ],
      },
      {
        id: "prediction-markets",
        title: "Prediction markets",
        icon: "dice",
        steps: [
          {
            type: "learn",
            title: "A price is a probability",
            body: (
              <>
                A prediction market asks a yes/no question: <B>“Will SOL be below $60 on Jan 15?”</B> A YES contract pays <B>$1</B> if yes, nothing if no. So if YES costs 25¢, traders think it&apos;s about a <B>25% chance</B>.
              </>
            ),
            widget: <ProbMarket />,
            tip: "Slide the price and see what the market believes.",
          },
          { type: "mc", prompt: "YES costs $0.25. What is the market saying?", options: ["SOL will hit $15", "About a 25% chance it happens", "About a 75% chance it happens", "Nothing, prices are random"], answer: 1, explain: "A contract that pays $1 trades near its chance of paying." },
          { type: "fill", before: "A YES contract pays", after: "if the answer is yes.", options: ["$0.25", "$1", "$100"], answer: 1, explain: "Every winning contract pays exactly $1." },
          { type: "tf", statement: "A cheaper YES contract pays more per dollar if it wins.", answer: true, explain: "At 10¢ you get 10 contracts per $1; at 50¢ only 2." },
          { type: "mc", prompt: "You spend $10 on YES at $0.20. What do you get if you're right?", options: ["$12", "$20", "$50", "$200"], answer: 2, explain: "$10 ÷ $0.20 = 50 contracts × $1 = $50." },
        ],
      },
    ],
  },
  {
    n: 2,
    title: "FEAR30",
    blurb: "Solana's fear gauge, built on-chain",
    lessons: [
      {
        id: "fear30",
        title: "Ladders → FEAR30",
        icon: "ladder",
        link: { href: "/fear30", label: "See the live ladders" },
        steps: [
          {
            type: "learn",
            title: "Crash prices reveal fear",
            body: (
              <>
                We run <B>ladders</B>: PREDICT pm-AMM markets on one date at several strikes below today&apos;s price. Nervous traders pay more for crash contracts. Working backwards from those prices gives the expected volatility. Blended to 30 days, that&apos;s <B>FEAR30</B>.
              </>
            ),
            widget: <LadderFear />,
            tip: "Make the market nervous and watch every price rise.",
          },
          { type: "order", prompt: "Put the FEAR30 recipe in order", items: ["Read ladder prices", "Solve the volatility they imply", "Blend to 30 days", "Smooth it for the perp"], explain: "Prices → volatility per ladder → 30-day blend → a 15-minute smoothed value for margin." },
          { type: "mc", prompt: "Crash contracts get more expensive at every strike. FEAR30…", options: ["rises", "falls", "stays the same"], answer: 0, explain: "Pricier crash protection means the market expects bigger moves." },
          { type: "tf", statement: "FEAR30 comes from an off-chain data provider.", answer: false, explain: "It's computed by the Unsettled program from on-chain pool state." },
          {
            type: "match",
            prompt: "Match the words",
            pairs: [
              ["Ladder", "several strikes, one date"],
              ["Strike", "the price in the question"],
              ["FEAR30", "30-day implied volatility"],
              ["Smoothed FEAR30", "used for margin"],
            ],
          },
        ],
      },
      {
        id: "settlement",
        title: "Fair settlement",
        icon: "shield",
        steps: [
          {
            type: "learn",
            title: "Settled by Pyth, not a person",
            body: (
              <>
                At expiry each market resolves from the <B>Pyth SOL/USD price</B>, and <B>anyone</B> can trigger it. The price must be published in a tight window right after expiry: <B>2 s</B> for a signed Hermes update, <B>60 s</B> for the push feed. Nobody can wait and pick a convenient price.
              </>
            ),
            widget: <SettleWindow />,
            tip: "Drag the publish time. Where does it get rejected?",
          },
          { type: "mc", prompt: "A push-feed price published 90 s after expiry is…", options: ["accepted", "rejected", "sent to an admin to decide"], answer: 1, explain: "The push feed must be within 60 s of expiry." },
          { type: "fill", before: "A signed Hermes update must be from 0 to", after: "seconds after expiry.", options: ["2", "60", "600"], answer: 0, explain: "Hermes serves the exact second, so the window can be just 2 s." },
          { type: "tf", statement: "The market's creator can choose the result.", answer: false, explain: "No one chooses: the program checks the Pyth price itself." },
          { type: "mc", prompt: "Who can trigger settlement?", options: ["Only the admin", "Only the market creator", "Anyone", "Only Pyth"], answer: 2, explain: "Settlement is permissionless. The rules, not the caller, decide the result." },
        ],
      },
    ],
  },
  {
    n: 3,
    title: "Trading the perp",
    blurb: "Long fear, short fear, and staying safe",
    lessons: [
      {
        id: "perp",
        title: "Long and short",
        icon: "chart",
        link: { href: "/trade", label: "Open the terminal" },
        steps: [
          {
            type: "learn",
            title: "Trade volatility itself",
            body: (
              <>
                <B>FEAR30-PERP</B> never expires. <B>Long</B> gains when FEAR30 rises; <B>short</B> gains when it falls. Each contract is worth <B>$0.01 per FEAR30 point</B>. Funding nudges the price toward the index.
              </>
            ),
            widget: <PerpPnl />,
            tip: "Pick a side, then drag where you close.",
          },
          { type: "mc", prompt: "Long 1,000 contracts at 80, close at 90. Profit before fees?", options: ["$10", "$100", "$1,000", "−$100"], answer: 1, explain: "1,000 × 10 points × $0.01 = $100." },
          { type: "tf", statement: "A short position gains when FEAR30 falls.", answer: true, explain: "Shorts profit when markets calm down." },
          { type: "fill", before: "Each contract is worth", after: "per FEAR30 point.", options: ["$0.01", "$0.10", "$1"], answer: 0, explain: "So 100 contracts gain $1 per point." },
          {
            type: "match",
            prompt: "Match the terms",
            pairs: [
              ["Long", "gains when fear rises"],
              ["Short", "gains when markets calm"],
              ["Funding", "keeps price near the index"],
              ["Taker fee", "0.1% per trade"],
            ],
          },
        ],
      },
      {
        id: "margin",
        title: "Margin & liquidation",
        icon: "gauge",
        steps: [
          {
            type: "learn",
            title: "Leverage, with a safety line",
            body: (
              <>
                To open, you deposit at least <B>33.34%</B> of the position&apos;s value: up to <B>3× leverage</B>. If losses take your margin down to <B>20%</B>, the position is liquidated, partly first. An <B>insurance fund</B> absorbs losses before any trader.
              </>
            ),
            widget: <MarginLiq />,
            tip: "Push leverage up and watch the danger zone get closer.",
          },
          { type: "mc", prompt: "Opening needs 33.34% margin. Maximum leverage?", options: ["2×", "3×", "5×", "Unlimited"], answer: 1, explain: "1 ÷ 0.3334 ≈ 3." },
          { type: "tf", statement: "More leverage moves your liquidation price closer to your entry.", answer: true, explain: "Less margin per contract means a smaller move wipes it out." },
          { type: "fill", before: "You're liquidated when margin falls to", after: "of the position.", options: ["20%", "33%", "50%"], answer: 0, explain: "That's the maintenance margin." },
          { type: "mc", prompt: "If a liquidation leaves a loss, who absorbs it first?", options: ["Other traders", "The insurance fund", "The Unsettled team", "Nobody"], answer: 1, explain: "The insurance fund takes first loss, funded by liquidation fees." },
        ],
      },
    ],
  },
  {
    n: 4,
    title: "Protect yourself",
    blurb: "Cover, hedges and your first trade",
    lessons: [
      {
        id: "cover",
        title: "Crash cover",
        icon: "umbrella",
        link: { href: "/cover", label: "Get crash cover" },
        steps: [
          {
            type: "learn",
            title: "Get paid if SOL falls",
            body: (
              <>
                Pick a price and a date, pay a little now. If SOL settles below your price, each contract pays <B>$1</B>. The further below today, the cheaper it is and the bigger the multiple. You can never lose more than you paid.
              </>
            ),
            widget: <CoverPayout />,
            tip: "Choose a strike, then drag where SOL settles.",
          },
          { type: "mc", prompt: "You pay $25 at $0.25 per contract. SOL settles below your price. You get…", options: ["$25", "$31.25", "$100", "It depends how far SOL fell"], answer: 2, explain: "$25 ÷ $0.25 = 100 contracts × $1." },
          { type: "tf", statement: "With crash cover you can lose more than you paid.", answer: false, explain: "The most you can lose is the price you paid." },
          { type: "mc", prompt: "SOL is at $72. Which cover is cheapest?", options: ["Below $70", "Below $66", "Below $58"], answer: 2, explain: "The further below today's price, the less likely, so the cheaper." },
          { type: "fill", before: "Cover pays", after: "per contract if SOL ends below your price.", options: ["$0.25", "$1", "$10"], answer: 1, explain: "All or nothing: $1 per contract." },
        ],
      },
      {
        id: "hedge",
        title: "Hedge my LP",
        icon: "drop",
        link: { href: "/hedge", label: "Size my hedge" },
        steps: [
          {
            type: "learn",
            title: "Your LP is a bet on calm",
            body: (
              <>
                Liquidity on Orca, Raydium or Meteora earns fees but <B>loses value when SOL swings</B>, more so in a tight range. A FEAR30 long gains when expected volatility rises. Sized right, it fills the hole.
              </>
            ),
            widget: <HedgeLp />,
            tip: "Push volatility up and compare the bars.",
          },
          { type: "mc", prompt: "Why does a FEAR30 long hedge an LP?", options: ["It pays fixed interest", "LPs lose when volatility rises; the long gains", "It stops SOL from moving", "It moves your LP to a safer pool"], answer: 1, explain: "They move in opposite directions when SOL gets wild." },
          { type: "tf", statement: "A tighter LP range needs a bigger hedge.", answer: true, explain: "A tight range concentrates your exposure to swings." },
          { type: "order", prompt: "Put Hedge my LP in order", items: ["Enter your LP size", "Pick your price range", "We size a FEAR30 long", "Open it in one go"], explain: "That's the whole flow on the Hedge my LP page." },
        ],
      },
      {
        id: "start",
        title: "Your first trade",
        icon: "key",
        steps: [
          {
            type: "learn",
            title: "Email, USDC, go",
            body: (
              <>
                Sign in with just an email (Turnkey) or your own wallet. On this demo, the faucet gives you test USDC on {NETWORK_LABEL === "Devnet" ? "Solana devnet" : "a mainnet fork"}. <B>Unsettled covers the network fee</B> for app actions, so you never need SOL.
              </>
            ),
            widget: <WalletFlow />,
            tip: "Click through the steps.",
          },
          { type: "mc", prompt: "Do you need SOL for network fees?", options: ["Yes, at least 1 SOL", "No, Unsettled covers them", "Only with an email wallet"], answer: 1, explain: "App actions are fee-covered. A first deposit or send must be at least $1." },
          { type: "tf", statement: "You can sign in with only an email.", answer: true, explain: "An email wallet is created for you with Turnkey." },
          { type: "fill", before: "On this demo, test USDC comes from the", after: ".", options: ["faucet", "bank", "exchange"], answer: 0, explain: "It's worth nothing, so you can try everything." },
        ],
      },
    ],
  },
];

export const ALL_LESSONS = COURSE.flatMap((u) => u.lessons.map((l) => ({ ...l, unit: u.n })));
export const XP_PER_LESSON = 15;
export const PERFECT_BONUS = 5;
