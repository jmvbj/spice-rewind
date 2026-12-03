---
inclusion: fileMatch
fileMatchPattern: ['src/core/audit.ts', 'src/core/rules.ts', '**/*.net']
---

# Hardware Audit Rules

Implemented in `src/core/audit.ts`; parameters live in `src/core/rules.ts` (`DEFAULT_RULES`). Findings are sorted by severity (error, warn, info), then rule id. `audit(model, rules, changedNets?)` keeps only findings touching a net in `changedNets` when supplied.

## Principle: the audit reads only the canonical SPICE text

`audit` always works on the SPICE view of a model (`parseSpice(generateSpice(model))`). Only what the SPICE text contains can influence a finding: designators, values, footprints, net names and connectivity. Pin names, original pin numbers and other netlist-only details never reach a rule, so `spiceaudit file.net`, `eda2spice file.net | spiceaudit` and the desktop app give identical findings (tests: `test/unit/audit.spice.test.ts`, Property 11). A check that needs information the SPICE text does not carry (for example whether a net is an I2C bus, which needs pin names) is not offered.

In the SPICE view ground nets are `GND`, auto-named nets with two or more pins are `AUTO_<hash>`, and one-pin auto nets are unconnected pins.

## Default Rule_Table

```typescript
export const DEFAULT_RULES: RuleTable = {
  powerNetPatterns: ['+3.3V', '+5V', 'VBUS', 'BAT', 'VCC', 'VDD', 'LDO*', 'DVDD'],
  minDecoupling: 1,
};
```

## Net classes

- Power_Net: name matches an entry of `powerNetPatterns` (`*` is a wildcard, e.g. `LDO*`).
- Ground_Net: `GND`, `AGND`, `PGND`, `DGND` or `0`, case-insensitive.
- Auto_Net: `$1N<digits>` or starts with `Net-(`.

## Rules

| Rule | Condition | Severity |
|---|---|---|
| Floating pin | A pin connected to nothing (NC), a pin alone on a named net, or a component with no pins on any net; no pin numbers are reported | warn |
| Single-ended passive | Two-pin R/C/L has one pin connected to nothing else | warn |
| Decoupling count | Per Power_Net, count capacitors between it and a Ground_Net | info |
| Decoupling minimum | Count is below `minDecoupling` | warn |
| Power-ground short | Power_Net tied to Ground_Net directly or through a 0 ohm resistor | error |
| Resistor divider | Two series resistors between Power_Net and Ground_Net, middle net on no other resistor; compute Vout from the resistor values and the nominal voltage from the net name or Rule_Table | info |
| BOM mismatch | Same value, different footprints; list designators and footprints | info |
| Unparseable value | Resistor value is not a number with optional suffix; skip value-dependent rules for it and name the component | info |

- Resistor values: number with optional suffix `k`, `M`, `R`, `u`, `n`, `p` (e.g. `4.7k`, `0.1UF` for capacitors).
- All thresholds come from the Rule_Table, never hard-coded.
- An empty model yields an empty findings list, not an error.
