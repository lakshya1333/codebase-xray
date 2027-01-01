'use client';
import { createContext, useContext } from 'react';
import type { ClientAnalysis } from '@/lib/types';

export const VIEWS = ['overview', 'map', 'explorer', 'flow', 'api', 'deps', 'start', 'impact', 'pr', 'task', 'tour'] as const;
export type View = (typeof VIEWS)[number];

export interface Workspace {
  a: ClientAnalysis;
  ai: boolean;
  go: (view: View, params?: Record<string, string | number | undefined>) => void;
  openFile: (path: string, line?: number, end?: number) => void;
  showOnMap: (path: string) => void;
  ask: (question: string, opts?: { file?: string; explain?: boolean }) => void;
  startTour: () => void;
  params: URLSearchParams;
}
export const Ctx = createContext<Workspace | null>(null);
export const useWs = () => useContext(Ctx)!;
export const qs = (a: ClientAnalysis) => `owner=${a.meta.owner}&name=${a.meta.name}&sha=${a.meta.id}`;
