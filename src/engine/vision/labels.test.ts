import { afterEach, describe, expect, it } from 'vitest';
import classesYaml from '../../../training/classes.yaml?raw';
import { DRISHTI_CONFIG, isThreatClass } from '../../config/constants';
import type { DetectedObjectRecord, LanguageTag } from '../../contracts';
import { countWords } from '../audio/brevity';
import { isCocoLabel, resolveIntent } from '../audio/intentRouter';
import { inferRoomType } from '../memory/roomInference';
import { nearestVehicle } from '../runtime';
import { composeAlertText } from '../safety/emergencyCallout';
import { hazardClassGroup } from '../safety/hazardEngine';
import {
  CANONICAL_CLASSES,
  CLASS_GROUPS,
  COCO_SSD_CLASSES,
  isCanonicalClass,
  isOnDeviceLabel,
  normalizeLabel,
  setActiveDetectorLabels,
  spokenLabel,
} from './labels';
import { SpatialRingBuffer, type RawDetection } from './spatialBuffer';

// ───────────────────── classes.yaml (tiny parser for its fixed layout) ─────────────────────

function yamlSection(name: string): string[] {
  const lines = classesYaml.split(/\r?\n/u);
  const start = lines.findIndex((l) => l.startsWith(`${name}:`));
  if (start < 0) throw new Error(`classes.yaml has no ${name}: section`);
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/u.test(line)) break; // next top-level key
    out.push(line.replace(/#.*$/u, ''));
  }
  return out;
}

function yamlNames(): string[] {
  const entries = yamlSection('names')
    .map((l) => /^\s+(\d+):\s*(\S+)\s*$/u.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => [Number(m[1]), m[2] ?? ''] as const);
  entries.sort((a, b) => a[0] - b[0]);
  entries.forEach(([id], i) => {
    expect(id).toBe(i);
  });
  return entries.map(([, name]) => name);
}

function yamlGroups(): Record<string, string[]> {
  const text = yamlSection('groups').join('\n');
  const groups: Record<string, string[]> = {};
  for (const m of text.matchAll(/^ {2}(\w+):\s*\[([^\]]*)\]/gmu)) {
    groups[m[1] ?? ''] = (m[2] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '');
  }
  return groups;
}

const YAML_NAMES = yamlNames();
const YAML_GROUPS = yamlGroups();
const LANGS: LanguageTag[] = ['hi-IN', 'gu-IN', 'en-IN'];

describe('canonical label space', () => {
  it('matches training/classes.yaml names, in ID order', () => {
    expect(YAML_NAMES).toHaveLength(59);
    expect([...CANONICAL_CLASSES]).toEqual(YAML_NAMES);
  });

  it('matches training/classes.yaml groups', () => {
    expect(Object.keys(YAML_GROUPS).sort()).toEqual(Object.keys(CLASS_GROUPS).sort());
    for (const [group, members] of Object.entries(CLASS_GROUPS)) {
      expect([...members], group).toEqual(YAML_GROUPS[group]);
    }
  });
});

describe('normalizeLabel', () => {
  it('maps COCO-SSD names onto the India classes', () => {
    expect(normalizeLabel('motorcycle')).toBe('motorcycle_scooter');
    expect(normalizeLabel('cell phone')).toBe('phone');
    expect(normalizeLabel('couch')).toBe('sofa');
    expect(normalizeLabel('dining table')).toBe('table');
    expect(normalizeLabel('cup')).toBe('glass_cup');
    expect(normalizeLabel('wine glass')).toBe('glass_cup');
    expect(normalizeLabel('cow')).toBe('cow_buffalo');
    expect(normalizeLabel('backpack')).toBe('bag');
    expect(normalizeLabel('handbag')).toBe('bag');
    expect(normalizeLabel('suitcase')).toBe('bag');
    expect(normalizeLabel('traffic light')).toBe('traffic_light');
    expect(normalizeLabel('potted plant')).toBe('potted_plant');
  });

  it('keeps COCO-only classes in snake_case', () => {
    expect(normalizeLabel('fire hydrant')).toBe('fire_hydrant');
    expect(normalizeLabel('stop sign')).toBe('stop_sign');
    expect(normalizeLabel('cat')).toBe('cat');
    for (const coco of COCO_SSD_CLASSES) {
      expect(normalizeLabel(coco), coco).toMatch(/^[a-z_]+$/u);
    }
  });

  it('passes every YOLO (classes.yaml) name through unchanged', () => {
    for (const name of YAML_NAMES) expect(normalizeLabel(name)).toBe(name);
  });

  it('is idempotent and tolerant of case, spaces and hyphens', () => {
    for (const label of [...COCO_SSD_CLASSES, ...YAML_NAMES]) {
      const once = normalizeLabel(label);
      expect(normalizeLabel(once)).toBe(once);
    }
    expect(normalizeLabel('  Cell Phone ')).toBe('phone');
    expect(normalizeLabel('e-rickshaw')).toBe('e_rickshaw');
    expect(normalizeLabel('glasses')).toBe('spectacles');
  });

  it('every COCO class an India class covers lands on a canonical name', () => {
    const covered = [
      'person',
      'bicycle',
      'car',
      'motorcycle',
      'bus',
      'truck',
      'dog',
      'cow',
      'cell phone',
      'couch',
      'dining table',
      'cup',
      'tv',
      'traffic light',
      'potted plant',
    ];
    for (const coco of covered) expect(isCanonicalClass(normalizeLabel(coco)), coco).toBe(true);
  });
});

describe('ingest normalization (SpatialRingBuffer)', () => {
  const det = (cls: string, x: number): RawDetection => ({
    bbox: [x, 100, 80, 80],
    class: cls,
    score: 0.9,
  });

  it('turns COCO-SSD names into canonical labels', () => {
    const buffer = new SpatialRingBuffer();
    const records = buffer.ingestFrame(
      [det('motorcycle', 0), det('cell phone', 200), det('couch', 400)],
      640,
      480,
      1000,
    );
    expect(records.map((r) => r.label).sort()).toEqual(['motorcycle_scooter', 'phone', 'sofa']);
    expect(buffer.findByLabel('cell phone')?.record.label).toBe('phone');
    expect(buffer.findByLabel('phone')?.record.trackId).toMatch(/^phone-/u);
  });

  it('keeps YOLO names as they are', () => {
    const buffer = new SpatialRingBuffer();
    const records = buffer.ingestFrame([det('auto_rickshaw', 0), det('pothole', 300)], 640, 480, 0);
    expect(records.map((r) => r.label).sort()).toEqual(['auto_rickshaw', 'pothole']);
  });

  it('applies the per-detector ingest score floor', () => {
    const buffer = new SpatialRingBuffer();
    const low: RawDetection = { ...det('car', 0), score: 0.32 };
    expect(buffer.ingestFrame([low], 640, 480, 0)).toHaveLength(0);
    buffer.setMinDetectionConfidence(DRISHTI_CONFIG.VISION.DETECTOR_THRESHOLDS.YOLO.MIN_CONFIDENCE);
    expect(buffer.ingestFrame([low], 640, 480, 100)).toHaveLength(1);
  });
});

describe('hazard classes use canonical names', () => {
  const E = DRISHTI_CONFIG.EMERGENCY;

  it('follow the classes.yaml groups', () => {
    expect([...E.VEHICLE_CLASSES]).toEqual(YAML_GROUPS.vehicle);
    expect([...E.GROUND_HAZARD_CLASSES]).toEqual(YAML_GROUPS.ground_hazard);
    for (const a of YAML_GROUPS.animal ?? []) expect(E.ANIMAL_CLASSES).toContain(a);
    for (const o of [...(YAML_GROUPS.head_height ?? []), 'pole', 'bollard', 'bench']) {
      expect(E.OBSTACLE_CLASSES).toContain(o);
    }
    for (const d of E.DROP_OFF_CLASSES) expect(E.GROUND_HAZARD_CLASSES).toContain(d);
  });

  it('never list a raw COCO name that normalization would rewrite', () => {
    const lists = [
      E.VEHICLE_CLASSES,
      E.ANIMAL_CLASSES,
      E.GROUND_HAZARD_CLASSES,
      E.DROP_OFF_CLASSES,
      E.OBSTACLE_CLASSES,
      E.THREAT_CLASSES,
      Object.keys(E.OBJECT_HEIGHT_M),
    ];
    for (const list of lists) for (const l of list) expect(normalizeLabel(l)).toBe(l);
  });

  it('an auto-rickshaw is a vehicle, a threat and the nearest vehicle', () => {
    expect(hazardClassGroup('auto_rickshaw')).toBe('VEHICLE');
    expect(hazardClassGroup(normalizeLabel('motorcycle'))).toBe('VEHICLE');
    expect(hazardClassGroup(normalizeLabel('cow'))).toBe('ANIMAL');
    expect(hazardClassGroup('open_drain_manhole')).toBe('GROUND');
    expect(hazardClassGroup('low_branch_wire')).toBe('OBSTACLE');
    expect(isThreatClass('auto_rickshaw')).toBe(true);
    expect(isThreatClass('e_rickshaw')).toBe(true);
    expect(isThreatClass('person')).toBe(false);

    const buffer = new SpatialRingBuffer();
    const records: DetectedObjectRecord[] = buffer.ingestFrame(
      [
        { bbox: [260, 150, 120, 150], class: 'auto_rickshaw', score: 0.8 },
        { bbox: [0, 150, 60, 150], class: 'person', score: 0.9 },
      ],
      640,
      480,
      0,
    );
    expect(nearestVehicle(records)?.label).toBe('auto_rickshaw');
  });

  it('every hazard class has a height prior', () => {
    for (const l of [...E.VEHICLE_CLASSES, ...E.GROUND_HAZARD_CLASSES, ...E.OBSTACLE_CLASSES]) {
      expect(E.OBJECT_HEIGHT_M[l], l).toBeGreaterThan(0);
    }
  });
});

describe('room inference and find-object use canonical labels', () => {
  it('scores rooms from canonical anchors', () => {
    expect(inferRoomType(['sofa', 'tv']).room).toBe('living_room');
    expect(inferRoomType(['table', 'chair']).room).toBe('dining_room');
    expect(inferRoomType(['auto_rickshaw', 'pothole']).room).toBe('street');
  });

  it('maps Indian words to canonical find targets', () => {
    const find = (q: string, lang: LanguageTag = 'hi-IN') => resolveIntent(q, lang).targetEntity;
    expect(find('auto kahan hai')).toBe('auto_rickshaw');
    expect(find('rickshaw kidhar hai')).toBe('auto_rickshaw');
    expect(find('e rickshaw kahan hai')).toBe('e_rickshaw');
    expect(find('toto kahan hai')).toBe('e_rickshaw');
    expect(find('cycle rickshaw kahan hai')).toBe('cycle_rickshaw');
    expect(find('cycle kahan hai')).toBe('bicycle');
    expect(find('scooty kahan hai')).toBe('motorcycle_scooter');
    expect(find('chashma kahan hai')).toBe('spectacles');
    expect(find('meri dawai kahan hai')).toBe('medicine_strip');
    expect(find('paise kahan hain')).toBe('currency_note');
    expect(find('chaabi kidhar hai')).toBe('keys');
    expect(find('gaay kahan hai')).toBe('cow_buffalo');
    expect(find('glass kahan hai')).toBe('glass_cup');
    expect(find('sofa kahan hai')).toBe('sofa');
    expect(find('mera phone kahan hai')).toBe('phone');
    // Inspection cues without a "where" word stay with the cloud reader.
    expect(resolveIntent('dawai pe kya likha hai', 'hi-IN').intent).toBe('IDENTIFY_ITEM');
  });
});

describe('on-device routing follows the active detector', () => {
  afterEach(() => {
    setActiveDetectorLabels(null);
  });

  it('COCO-SSD: spectacles and keys go to the cloud; YOLO: on-device', () => {
    expect(isOnDeviceLabel('spectacles')).toBe(false);
    expect(isOnDeviceLabel('cell phone')).toBe(true);
    expect(isCocoLabel('phone')).toBe(true);
    expect(isCocoLabel('keys')).toBe(false);
    expect(resolveIntent('chashma kahan hai', 'hi-IN').routeTarget).toBe('CLOUD_GEMINI_VLM');

    setActiveDetectorLabels(YAML_NAMES);
    expect(isOnDeviceLabel('spectacles')).toBe(true);
    expect(isOnDeviceLabel('cat')).toBe(false);
    expect(resolveIntent('chashma kahan hai', 'hi-IN').routeTarget).toBe('EDGE_SPATIAL_BUFFER');
    expect(resolveIntent('wallet kahan hai', 'en-IN').routeTarget).toBe('CLOUD_GEMINI_VLM');
  });
});

describe('spokenLabel', () => {
  it('has a hi / gu / en name for every class in classes.yaml', () => {
    for (const name of YAML_NAMES) {
      for (const lang of LANGS) {
        const spoken = spokenLabel(name, lang);
        expect(spoken, `${name} ${lang}`).not.toBe('');
        expect(spoken, `${name} ${lang}`).not.toContain('_');
      }
    }
  });

  it('says the Indian names', () => {
    expect(spokenLabel('auto_rickshaw', 'hi-IN')).toBe('auto');
    expect(spokenLabel('e_rickshaw', 'hi-IN')).toBe('e-rickshaw');
    expect(spokenLabel('cow_buffalo', 'hi-IN')).toBe('gaay ya bhains');
    expect(spokenLabel('open_drain_manhole', 'hi-IN')).toBe('khula naala');
    expect(spokenLabel('stairs_down', 'hi-IN')).toBe('neeche seedhiyan');
    expect(spokenLabel('spectacles', 'gu-IN')).toBe('chashma');
    expect(spokenLabel('medicine_strip', 'en-IN')).toBe('medicine strip');
  });

  it('normalizes detector names first', () => {
    expect(spokenLabel('cell phone', 'hi-IN')).toBe('phone');
    expect(spokenLabel('motorcycle', 'gu-IN')).toBe('bike');
    expect(spokenLabel('couch', 'en-IN')).toBe('sofa');
  });

  it('falls back to en-IN for other languages, then to the plain label', () => {
    const tamil = 'ta-IN' as LanguageTag;
    expect(spokenLabel('auto_rickshaw', tamil)).toBe('auto');
    expect(spokenLabel('open_drain_manhole', tamil)).toBe('open drain');
    expect(spokenLabel('hair drier', 'hi-IN')).toBe('hair drier');
    expect(spokenLabel('hair drier', 'hi-IN', 'alert')).toBe('hair-drier');
  });

  it('alert forms fit every alert template within the word cap', () => {
    const labels = [...YAML_NAMES, ...COCO_SSD_CLASSES];
    for (const label of labels) {
      for (const language of LANGS) {
        const words = countWords(spokenLabel(label, language, 'alert'));
        expect(words, `${label} ${language}`).toBeLessThanOrEqual(language === 'gu-IN' ? 1 : 2);
        for (const kind of ['VEHICLE', 'ANIMAL', 'GROUND', 'OBSTACLE'] as const) {
          for (const reason of [null, 'DROP_OFF']) {
            const text = composeAlertText(
              { tier: 'DANGER', kind, label, direction: 'LEFT', steps: 9, reason },
              language,
            );
            expect(countWords(text), text).toBeLessThanOrEqual(
              DRISHTI_CONFIG.EMERGENCY.MAX_ALERT_WORDS,
            );
          }
        }
      }
    }
  });
});

describe('spokenLabel in the seven added languages', () => {
  it('uses native-script names for COCO and canonical labels', () => {
    expect(spokenLabel('cell phone', 'ta-IN')).toBe('போன்');
    expect(spokenLabel('chair', 'mr-IN')).toBe('खुर्ची');
    expect(spokenLabel('car', 'bn-IN', 'alert')).toMatch(/\p{Script=Bengali}/u);
  });

  it('falls back to English when a language has no name', () => {
    expect(spokenLabel('auto_rickshaw', 'kn-IN')).not.toBe('');
  });
});
