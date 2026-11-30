import { overpassElements } from './overpass.client.js';

describe('overpassElements', () => {
  it('returns the elements of a complete answer', () => {
    const elements = [{ type: 'node', id: 1, lat: 47.76, lon: 27.93, tags: { amenity: 'cafe', name: 'A' } }];
    expect(overpassElements(JSON.stringify({ version: 0.6, elements }))).toEqual(elements);
    expect(overpassElements(JSON.stringify({ elements: [] }))).toEqual([]);
  });

  it('rejects a partial answer cut by a timeout or out of memory', () => {
    const timedOut = { elements: [{ type: 'node', id: 1 }], remark: 'runtime error: Query timed out in "query" at line 3 after 181 seconds.' };
    expect(() => overpassElements(JSON.stringify(timedOut))).toThrow(/incomplete answer/);
    const memory = { elements: [], remark: 'runtime error: Query run out of memory using about 2048 MB of RAM.' };
    expect(() => overpassElements(JSON.stringify(memory))).toThrow(/incomplete answer/);
  });

  it('rejects an answer without elements', () => {
    expect(() => overpassElements('{"remark":"nothing"}')).toThrow(/without elements/);
  });
});
