import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { DragPoint, DragSplits } from '../analysis/drag';
import type { Smoothness } from '../analysis/smoothness';
import type { TelemetrySample } from '../sensors/types';

export interface StoredSample extends TelemetrySample {
  /** se os eixos estavam calibrados nesta amostra */
  cal: boolean;
}

export interface SessionStats {
  /** metros */
  distance: number;
  /** m/s */
  maxSpeed: number;
  maxAccelG: number;
  maxBrakeG: number;
  maxLateralG: number;
}

export interface Session {
  id: string;
  startedAt: number;
  /** null enquanto grava (ou se a app foi fechada a meio) */
  endedAt: number | null;
  simulated: boolean;
  /** perfil de veículo do simulador */
  vehicle?: string;
  stats: SessionStats;
  smoothness: Smoothness | null;
}

export interface DragRun {
  id: string;
  at: number;
  simulated: boolean;
  splits: DragSplits;
  curve: DragPoint[];
  /** segundos entre a luz verde e o movimento */
  reaction?: number | null;
}

export interface BrakeRun {
  id: string;
  at: number;
  simulated: boolean;
  fromKmh: number;
  distance: number;
  time: number;
}

export interface StageRun {
  id: string;
  /** sessão usada como referência */
  referenceId: string;
  at: number;
  simulated: boolean;
  total: number;
  delta: number;
}

interface Schema extends DBSchema {
  sessions: { key: string; value: Session };
  chunks: { key: [string, number]; value: { sessionId: string; seq: number; samples: StoredSample[] } };
  drags: { key: string; value: DragRun };
  brakes: { key: string; value: BrakeRun };
  stages: { key: string; value: StageRun };
}

let dbPromise: Promise<IDBPDatabase<Schema>> | null = null;

const db = () =>
  (dbPromise ??= openDB<Schema>('drivemetrics', 2, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('sessions', { keyPath: 'id' });
        d.createObjectStore('chunks', { keyPath: ['sessionId', 'seq'] });
        d.createObjectStore('drags', { keyPath: 'id' });
      }
      if (oldVersion < 2) {
        d.createObjectStore('brakes', { keyPath: 'id' });
        d.createObjectStore('stages', { keyPath: 'id' });
      }
    },
  }));

const chunkRange = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

export const putSession = async (s: Session) => void (await (await db()).put('sessions', s));
export const getSession = async (id: string) => (await db()).get('sessions', id);
export const listSessions = async () =>
  (await (await db()).getAll('sessions')).sort((a, b) => b.startedAt - a.startedAt);

/** Grava o bloco e o resumo na mesma transação, para nunca ficarem dessincronizados. */
export async function appendChunk(session: Session, seq: number, samples: StoredSample[]) {
  const tx = (await db()).transaction(['sessions', 'chunks'], 'readwrite');
  await Promise.all([
    tx.objectStore('chunks').put({ sessionId: session.id, seq, samples }),
    tx.objectStore('sessions').put(session),
    tx.done,
  ]);
}

export async function getSamples(id: string): Promise<StoredSample[]> {
  return (await (await db()).getAll('chunks', chunkRange(id))).flatMap((c) => c.samples);
}

export async function deleteSession(id: string) {
  const tx = (await db()).transaction(['sessions', 'chunks'], 'readwrite');
  await Promise.all([
    tx.objectStore('sessions').delete(id),
    tx.objectStore('chunks').delete(chunkRange(id)),
    tx.done,
  ]);
}

export const putDrag = async (r: DragRun) => void (await (await db()).put('drags', r));
export const listDrags = async () => (await (await db()).getAll('drags')).sort((a, b) => b.at - a.at);
export const deleteDrag = async (id: string) => (await db()).delete('drags', id);

export const putBrake = async (r: BrakeRun) => void (await (await db()).put('brakes', r));
export const listBrakes = async () => (await (await db()).getAll('brakes')).sort((a, b) => b.at - a.at);
export const deleteBrake = async (id: string) => (await db()).delete('brakes', id);
export const putStage = async (r: StageRun) => void (await (await db()).put('stages', r));
export const listStages = async () => (await (await db()).getAll('stages')).sort((a, b) => b.at - a.at);
