// This package's version and the client tag the SDK sends with it. Written here, not read from package.json, because the
// edge entry (fetch.ts) has no file system; test/client-tag.test.ts keeps the two equal.
import { telemetryClientValue } from '@agentkubeapp/spec';

export const CORE_VERSION = '0.3.0';

/** The tag of a call made through the SDK (`sdk/<version>`), unless the app using it names itself (ClientOptions `client`). */
export const SDK_CLIENT = telemetryClientValue('sdk', CORE_VERSION);
/** The tag of the terminal sign-in (browserSignIn): it is only ever started by the CLI, released with this package. */
export const CLI_SIGNIN_CLIENT = telemetryClientValue('cli', CORE_VERSION);
