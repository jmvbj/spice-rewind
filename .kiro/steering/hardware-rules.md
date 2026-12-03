---
inclusion: fileMatch
fileMatchPattern: ['src/core/audit.ts', 'src/core/rules.ts', '**/*.net']
---

# Hardware Audit Rules

Implemented in `src/core/audit.ts`; parameters live in `src/core/rules.ts` (`DEFAULT_RULES`). Findings are sorted by severity (error, warn, info), then rule id. `audit(model, rules, changedNets?)` keeps only findings touching a net in `changedNets` when supplied.

## Default Rule_Table

```typescript
export const DEFAULT_RULES: RuleTable = {
  powerNetPatterns: ['+3.3V', '+5V', 'VBUS', 'BAT', 'VCC', 'VDD', 'LDO*', 'DVDD'],
  pullupMinOhms: 1_000,
  pullupMaxOhms: 10_000,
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
| Floating pin | Pin belongs to no net, or to a net containing only that pin | warn |
| Single-ended passive | Two-pin R/C/L has one pin on a net with no other pin | warn |
| Missing I2C pull-up | Net is an I2C net (net name contains `SDA` or `SCL`, case-insensitive, or any pin on it has a part pin name containing `SDA` or `SCL`, e.g. `QMC5883L-SCL`) and no resistor on it has its other pin on a Power_Net | error |
| Decoupling count | Per Power_Net, count capacitors between it and a Ground_Net | info |
| Decoupling minimum | Count is below `minDecoupling` | warn |
| Power-ground short | Power_Net tied to Ground_Net directly or through a 0 ohm resistor | error |
| Resistor divider | Two series resistors between Power_Net and Ground_Net, middle net on no other resistor; compute Vout from the resistor values and the nominal voltage from the net name or Rule_Table | info |
| BOM mismatch | Same value, different footprints; list designators and footprints | info |
| Unparseable value | Resistor value is not a number with optional suffix; skip value-dependent rules for it and name the component | info |

- Resistor values: number with optional suffix `k`, `M`, `R`, `u`, `n`, `p` (e.g. `4.7k`, `0.1UF` for capacitors).
- Pull-up resistance range is `pullupMinOhms`..`pullupMaxOhms`; all thresholds come from the Rule_Table, never hard-coded.
- An empty model yields an empty findings list, not an error.
