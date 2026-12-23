import type { RoomType } from '../model/types';

export interface ImportReport {
  fileName: string;
  scannerApp: string;
  durationMs: number;
  rooms: { id: string; name: string; area: number; unnamed: boolean; tiny: boolean; suggestion?: RoomType; reason?: string }[];
  walls: number;
  doors: number;
  windows: number;
  openings: number;
  furniture: { category: string; count: number; libraryId: string }[];
  warnings: string[];
  areaInterior: number;
  areaGross: number;
}
