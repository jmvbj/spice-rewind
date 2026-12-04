SPICE Rewind - sample netlists
==============================

Real JLC EDA exports (PROTEL NETLIST 2.0) of an RP2354A + AXP173 board:

  versionA.net  original revision (72 components, 43 nets)
  versionB.net  rev B: R13 removed (the 4.7k pull-up from +3.3V to IO1/SCL)
  versionC.net  rev C: same circuit as B, only 12 parts re-numbered

Try it:
  1. Start SPICE Rewind and click ADD FOLDER... Choose an empty folder.
  2. Copy versionA.net into that folder. Version #1 appears.
  3. Copy versionB.net into it. A notification and a beep announce version #2;
     the diff shows "- R13".
  4. Copy versionC.net into it, then switch the diff to TOPOLOGY:
     the re-numbering is reported as 0 real changes.

Windows SmartScreen may warn because the build is not signed:
click "More info", then "Run anyway".
