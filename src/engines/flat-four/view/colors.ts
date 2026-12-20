/** Colours of the flow particles and their legend swatches. */
export const FLOW_COLORS = {
  air: 0x4da3ff,
  fuel: 0x2fd6a0,
  exhaust: 0xff7a3d,
  oil: 0xe6a817,
  cooling: 0xa9d6ff,
  wash: 0xd6e9ff,
  spark: 0xb39cff,
};

export const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;
