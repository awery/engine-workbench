import { describe, expect, it } from 'vitest';
import { readAddress, writeAddress } from '../src/ui/address';

describe('the address of the page', () => {
  it('names only the engine while it is looked at as it comes', () => {
    expect(writeAddress('', 'turbojet', {})).toBe('?engine=turbojet');
    expect(readAddress('?engine=turbojet')).toEqual({ engine: 'turbojet', look: {} });
    expect(readAddress('')).toEqual({ engine: undefined, look: {} });
  });

  it('gives back the view it was written from', () => {
    const look = { cut: 'long', moved: -0.057, camera: { position: [1.234, -0.5, 0], target: [0.08, -0.03, 0.001] } } as const;
    const search = writeAddress('', 'flat-four', { ...look, camera: { position: [...look.camera.position], target: [...look.camera.target] } });
    expect(search).toBe('?engine=flat-four&cut=long&at=-57&view=1.234_-0.5_0_0.08_-0.03_0.001');
    expect(readAddress(search)).toEqual({ engine: 'flat-four', look });
  });

  it('tells no cutaway at all from the one the engine comes with', () => {
    expect(writeAddress('', 'turbojet', { cut: null })).toBe('?engine=turbojet&cut=none');
    expect(readAddress('?engine=turbojet&cut=none').look).toEqual({ cut: null });
  });

  it('forgets the last engine and leaves alone what is not its own', () => {
    expect(writeAddress('?engine=turbojet&cut=long&at=20&view=1_2_3_4_5_6&from=chat', 'turbofan', {})).toBe('?from=chat&engine=turbofan');
  });

  it('passes over what makes no sense', () => {
    for (const search of ['?at=zz', '?at=Infinity', '?view=1_2', '?view=', '?view=a_b_c_d_e_f', '?view=NaN_1_2_3_4_5', '?view=1_1_1_1_1_1', '?view=1e9_0_0_0_0_0', '?cut=']) {
      expect(readAddress(search).look, search).toEqual({});
    }
  });
});
