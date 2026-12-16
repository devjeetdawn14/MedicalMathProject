import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRTStructDataSet, RTSTRUCT_SOP_CLASS } from './rtstruct-import.js';

const uid = {
  frame: '1.2.3.4.1',
  study: '1.2.3.4.2',
  series: '1.2.3.4.3',
  sop1: '1.2.3.4.4',
  sop2: '1.2.3.4.5'
};
const geometry = [
  { frameUID: uid.frame, studyUID: uid.study, seriesUID: uid.series, sopUID: uid.sop1, position: [0, 0, 0], orientation: [1, 0, 0, 0, 1, 0] },
  { frameUID: uid.frame, studyUID: uid.study, seriesUID: uid.series, sopUID: uid.sop2, position: [0, 0, 0], orientation: [1, 0, 0, 0, 1, 0] }
];

function item(fields = {}, sequences = {}) {
  return {
    elements: Object.fromEntries(Object.entries(sequences).map(([tag, values]) => [
      tag, { items: values.map((value) => ({ dataSet: value })) }
    ])),
    string(tag) { return fields[tag] ?? ''; }
  };
}
function fixture(overrides = {}) {
  const contour = item({
    x30060042: 'CLOSED_PLANAR',
    x30060046: '4',
    x30060050: '0\\0\\0\\10\\0\\0\\10\\10\\0\\0\\10\\0'
  }, {
    x30060016: [item({ x00081155: uid.sop2 })]
  });
  const roi = item({
    x30060022: '1',
    x30060026: 'Target',
    x30060024: uid.frame
  });
  const roiContour = item({
    x30060084: '1',
    x3006002a: '255\\0\\0'
  }, { x30060040: [contour] });
  const series = item({ x0020000e: uid.series }, {
    x30060016: [
      item({ x00081155: uid.sop1 }),
      item({ x00081155: uid.sop2 })
    ]
  });
  const study = item({ x00081155: uid.study }, { x30060014: [series] });
  const frame = item({ x00200052: uid.frame }, { x30060012: [study] });
  return item({
    x00080016: RTSTRUCT_SOP_CLASS,
    x30060002: 'Research structures'
  }, {
    x30060010: [frame],
    x30060020: [roi],
    x30060039: [roiContour],
    ...overrides
  });
}

test('imports RTSTRUCT contours only when CT study geometry references match', () => {
  const result = parseRTStructDataSet(fixture(), geometry);
  assert.equal(result.label, 'Research structures');
  assert.equal(result.structures.length, 1);
  assert.equal(result.structures[0].name, 'Target');
  assert.equal(result.structures[0].color, '#ff0000');
  assert.equal(result.structures[0].contours[0].sliceIndex, 1);
  assert.deepEqual(result.structures[0].contours[0].points[0], [0, 0, 0]);
});

test('rejects a different Frame of Reference', () => {
  const mismatched = [
    { ...geometry[0], frameUID: '9.9.9' },
    { ...geometry[1], frameUID: '9.9.9' }
  ];
  assert.throws(() => parseRTStructDataSet(fixture(), mismatched), /Frame of Reference/);
});

test('rejects a different CT Study Instance UID', () => {
  const mismatched = geometry.map((record) => ({ ...record, studyUID: '9.9.7' }));
  assert.throws(() => parseRTStructDataSet(fixture(), mismatched), /Study Instance UID/);
});

test('rejects a different CT series', () => {
  const mismatched = geometry.map((record) => ({ ...record, seriesUID: '9.9.8' }));
  assert.throws(() => parseRTStructDataSet(fixture(), mismatched), /Series Instance UID/);
});

test('rejects missing contour image references', () => {
  const badContour = item({
    x30060042: 'CLOSED_PLANAR',
    x30060046: '3',
    x30060050: '0\\0\\0\\1\\0\\0\\1\\1\\0'
  });
  const badRoiContour = item({ x30060084: '1' }, { x30060040: [badContour] });
  const good = fixture({ x30060039: [badRoiContour] });
  assert.throws(() => parseRTStructDataSet(good, geometry), /exactly one CT image/);
});

test('rejects non-planar or open contour types', () => {
  const badContour = item({
    x30060042: 'POINT',
    x30060046: '3',
    x30060050: '0\\0\\0\\1\\0\\0\\1\\1\\0'
  }, { x30060016: [item({ x00081155: uid.sop1 })] });
  const badRoiContour = item({ x30060084: '1' }, { x30060040: [badContour] });
  assert.throws(() => parseRTStructDataSet(fixture({ x30060039: [badRoiContour] }), geometry), /Unsupported contour type/);
});

test('rejects contour coordinates outside the referenced CT image plane', () => {
  const offPlaneContour = item({
    x30060042: 'CLOSED_PLANAR',
    x30060046: '4',
    x30060050: '0\\\\0\\\\4\\\\10\\\\0\\\\4\\\\10\\\\10\\\\4\\\\0\\\\10\\\\4'
  }, {
    x30060016: [item({ x00081155: uid.sop2 })]
  });
  const badRoiContour = item({ x30060084: '1' }, { x30060040: [offPlaneContour] });
  assert.throws(
    () => parseRTStructDataSet(fixture({ x30060039: [badRoiContour] }), geometry),
    /do not lie on their referenced CT image plane/
  );
});
