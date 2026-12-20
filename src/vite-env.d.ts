/// <reference types="vite/client" />
interface Window {
  muzerDesktop?: { pickFolder(purpose: 'music' | 'output' | 'recovery'): Promise<{cancelled: boolean; path: string}> };
}
