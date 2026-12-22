import { useSyncExternalStore } from 'react';
import { controller } from '../app/controller';
import { getSettings, subscribeSettings } from '../app/settings';

/** Re-renderiza só quando há um evento discreto do controlador. */
export const useVersion = () => useSyncExternalStore(controller.subscribe, () => controller.version);

export const useSettings = () => useSyncExternalStore(subscribeSettings, getSettings);
