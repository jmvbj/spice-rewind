// Shared core types. Pure: no Node/DOM/Electron imports.

export interface Warning {
  code: string;
  message: string;
}

export interface EngineError {
  code:
    | 'EMPTY'
    | 'UNKNOWN_FORMAT'
    | 'UNCLOSED_BLOCK'
    | 'UNBALANCED_PARENS'
    | 'PARSE'
    | 'NOT_FOUND';
  message: string;
  /** 1-based source line when known */
  line?: number;
}

export type Result<T> =
  | { ok: true; value: T; warnings: Warning[] }
  | { ok: false; error: EngineError; warnings: Warning[] };

export type ElectricalType =
  | 'Passive'
  | 'Input'
  | 'Output'
  | 'Bidirectional'
  | 'Power'
  | 'Open'
  | 'Unknown';

export interface Pin {
  /** e.g. "U2" */
  designator: string;
  /** e.g. "26" */
  pinId: string;
  /** e.g. "RP2354A-RUN" */
  partPinName?: string;
  electricalType?: ElectricalType;
}

export interface Component {
  /** e.g. "R13" */
  designator: string;
  /** PARTTYPE, e.g. "Res_0603" */
  partType: string;
  /** FOOTPRINT, e.g. "R0603" */
  footprint: string;
  /** from "Value"/"Name" property, e.g. "4.7k" */
  value?: string;
  /** all key/value pairs */
  properties: Record<string, string>;
}

export interface Net {
  /** "IO1", "+3.3V", "$1N154" */
  name: string;
  pins: Pin[];
}

export interface NetlistModel {
  sourceName: string;
  format: 'protel' | 'kicad';
  components: Component[];
  nets: Net[];
}
