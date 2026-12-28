# The Latch strategy chip: a rulebook

This is the standard a strategy chip must meet to decide trades for a Latch vault. It is written so that anyone can design their own chip — a different way of deciding when to buy or sell, and how much — without reading Latch's contracts.

Every rule here is taken from the code that enforces it: `contracts/LatchVault.sol` and `circuits/circuit2.py`. Where this page and the code ever disagree, the code is what runs.

## Where this stands today

- **Live:** every Latch vault is decided by **circuit #2** on the TapeOut processor `0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813` on X Layer. Circuit #2 follows this rulebook; it is the reference chip.
- **Not yet built:** a way for a vault to use any other chip. Today's factory (`LatchFactory2`) is fixed to circuit #2 and cannot be changed. Letting vault owners choose from a list of reviewed chips needs a new factory, and that new factory needs a professional audit before it holds money.

So a chip that meets this rulebook can be designed, taped out and checked today, but no Latch vault will use it until that new factory exists.

## Words used here

| Word | Meaning |
|---|---|
| **Chip** (or **circuit**) | A decision box made of logic gates, published on chain. Same facts in, same answer out, forever. |
| **Bit** | One yes/no, written 1 or 0. |
| **Slot** | One input bit, numbered 0 to 15. Several slots together can count higher than yes/no: 2 slots give 4 levels, 3 slots give 8. |
| **NAND gate** | The only building block. It takes two bits and answers 0 only when both are 1. Every rule can be built from NAND gates alone. |
| **Netlist** | The wiring diagram: which gate connects to which. |
| **Tape out** | Publish the netlist on the TapeOut processor, where it gets a number (its **circuit ID**) and can never be changed. |
| **Processor** | The contract that runs taped-out chips: give it a circuit ID and the input bits, get the output bits back. |

## How a vault asks

The vault calls the processor:

```solidity
bytes memory out = processor.eval(circuitId, abi.encodePacked(uint8(inputs & 0xff), uint8(inputs >> 8)));
```

- **The question** is 2 bytes. The first byte holds slots 0–7, the second holds slots 8–15. Slot 0 is the lowest bit of the first byte.
- **The answer** is read from the first byte only: bit 0 is **allow**, bit 1 is **k0**, bit 2 is **k1**. An empty answer is refused (`BadEval`).
- **Size:** the multiplier is `k = k0 + 2 × k1`, so 0, 1, 2 or 3. The vault trades `k × base amount`, then cuts that down to the owner's per-trade limit, what is left of today's limit, and what the vault can pay. If allow is 0, the vault treats k as 0.

## The 16 slots

The vault fills every slot itself from the chain and its own settings. A chip cannot see anything else.

| Slots | What they say | How the vault measures it |
|---|---|---|
| **0** | The vault is paused | Must be **0** for a trade. |
| **1** | The caller is the vault's allowed agent | The agent the owner chose, and not switched off by Latch's guardian. |
| **2** | The output goes to the owner's fixed wallet | Always **1**: the vault can only ever pay its owner's wallet. |
| **3** | The price is acceptable | The 30-minute average is inside the owner's ceiling (Buy) or floor (Take Profit), the live price is within about 1% of that average, and the worst accepted fill is inside the limit. |
| **4** | The trade is within the per-trade limit | Between the minimum trade and the owner's per-trade limit. |
| **5** | Today's limit and spacing allow it | Inside today's limit, and enough time since the last trade. |
| **6** | The vault can pay | It holds the trade amount plus the fee. |
| **7–9** | How far the price has moved in the owner's favour | Compared with the owner's reference price, using the 30-minute average (below it for Buy, above it for Take Profit). Levels: **0** none, **1** under 5%, **2** 5–10%, **3** 10–15%, **4** 15–20%, **5** 20–30%, **6** 30–40%, **7** 40% or more. |
| **10–11** | How jumpy the market is | The distance between the live price and the 30-minute average, in Uniswap ticks (1 tick ≈ 0.01%). Levels: **0** calm (under 15), **1** mild (under 35), **2** jumpy (under 60), **3** very jumpy (60 or more). At 100 or more nobody trades at all. |
| **12–13** | The owner's strategy | **0** steady, **1** dips only (rises only, for Take Profit), **2** smart, **3** ladder. |
| **14–15** | Reserved | Always **0** today. Kept for future use. |

Slots 0–6 together are the **safety facts**. When all of them are fine, they read `0x7e`: slot 0 is 0, and slots 1–6 are 1.

## The hard rules

A chip that breaks any of these must not decide trades for a Latch vault.

1. **Say no whenever a safety fact fails.** If slots 0–6 are anything other than `0x7e`, allow must be 0.
2. **Say no whenever a reserved slot is not 0.** If slot 14 or 15 is 1, allow must be 0. This keeps today's chips from guessing at a meaning that does not exist yet.
3. **Give size 0 whenever the answer is no.** If allow is 0, k0 and k1 must both be 0.
4. **Fit the shape:** 16 inputs, 3 outputs, in the order allow, k0, k1.

`scripts/check-strategy-chip.mjs` checks all four on every one of the 65,536 possible inputs. Because there are only 65,536, a chip can be proven to follow the rules in every case, not just tested on samples.

## What is up to the designer

Everything else: when to trade and how big, for every combination of move, jumpiness and strategy, as long as safety is fine.

A few things worth knowing:

- **Allow with k = 0 means no trade.** It is harmless, but it reads more clearly to say allow = 0.
- **You may ignore any slot you like**, for example the strategy slots, if your chip has only one way of deciding. Then it decides the same way whatever strategy the owner picked, which owners should be told.
- **Keep the meaning of the slots.** A chip that read slot 7 as something other than the move would still be "safe" (rules 1–3 hold) but would trade at times the owner did not expect.

## What a chip cannot break

The vault checks these in Solidity on every trade, whatever the chip says. They are the reason a bad chip can make bad choices but cannot take the owner's money.

- Only the owner's allowed agent can trigger a trade.
- Never more than the per-trade limit, never more than today's limit, never more often than the owner's spacing.
- Only on the one pinned Uniswap pool, only inside the owner's ceiling or floor, only when the live price is within about 1% of the 30-minute average, and only for a fill no worse than the owner's slippage allows.
- The output goes only to the owner's fixed wallet. Nothing in the vault can withdraw except the owner.

## Why the vault asks twice

The size of a trade depends on the chip's multiplier, but some safety facts (the limits, whether the vault can pay) depend on the size. So the vault asks in two steps:

1. It asks the chip assuming every safety fact is fine (`0x7e`), to get a multiplier, and works out the trade size from it.
2. It measures the real safety facts for that size. If they are all fine, the first answer stands. If any fails, it asks the chip again with the real facts, and does not trade.

If the chip says yes in step 2 even though a safety fact failed, the vault refuses with the error `Backstop`. That is rule 1 being caught. The vault still does not trade.

## The reference chip: circuit #2

101 NAND gates. Its netlist is `circuits/circuit2.json` and its builder is `circuits/circuit2.py`. When every safety fact is fine, it answers:

| Strategy | Calm or mild market | Jumpy market | Very jumpy market |
|---|---|---|---|
| **Steady** | 1× every time | 1× | 1× |
| **Dips only** | 1× on any move in your favour | 1× | 1× |
| **Smart** | 1×; 2× from 10%; 3× from 20% | 1× | no trade |
| **Ladder** | no trade under 5%; 1× from 5%; 2× from 15%; 3× from 30% | 1× from 5% | no trade |

## The file format (TAP-02)

A chip is a JSON file like `circuits/circuit2.json`:

```json
{ "inputs": 16, "outputs": 3, "outputOrder": ["allow", "k0", "k1"], "gates": 101,
  "tap02": [[3, 4], [18, 18], ...], "netlist": "0x00000003000004..." }
```

- **`tap02`** lists the gates in order. Each gate is a pair of wire numbers, and its output is a NAND of those two wires.
- **Wire numbers:** 0 is always 0, 1 is always 1, 2–17 are slots 0–15, and each gate adds the next wire (the first gate is wire 18). A gate may only use wires that already exist.
- **The last three gates are the outputs**, in the order allow, k0, k1.
- **`netlist`** is the same list packed for the processor: for each gate, a zero byte, then each wire number in 3 bytes. This is what gets taped out.

## Checking a chip

```bash
# Offline: the hard rules on all 65,536 inputs, and the chip's full answer table
node scripts/check-strategy-chip.mjs path/to/your-chip.json

# Circuit #2 against the live processor on X Layer, all 65,536 inputs (read-only)
node scripts/verify-circuit2.mjs https://rpc.xlayer.tech 0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813 2
```

The second script compares the live chip with circuit #2's own rules, so it only applies to circuit #2.
