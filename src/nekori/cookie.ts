// Authoring-only declarations. @nekori/api supplies the checked, per-load cookie facade.
import type { HostBindings } from '@nekori/api';

type Modules = Extract<HostBindings['modules'], (...args: never[]) => unknown>;
type Cookies = ReturnType<Parameters<Modules>[0]['createCookies']>;

export declare const set: Cookies['set'];
export declare const get: Cookies['get'];
export declare const setFromResponse: Cookies['setFromResponse'];
export declare const flush: Cookies['flush'];
