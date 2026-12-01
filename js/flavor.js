// Which server this copy talks to. The installer rewrites the FLAVOR line:
// '8' = PNET v8, '4' = PNETLab 4.x, 'eve' = EVE-NG (Community or Pro).
export const FLAVOR = '8';
export const IS4 = FLAVOR === '4';
export const ISEVE = FLAVOR === 'eve';
// Consoles run in the server's Guacamole (/html5/) on PNETLab 4.x and EVE-NG.
export const GUAC = IS4 || ISEVE;
export const PLATFORM = ISEVE ? 'EVE-NG' : 'PNET';
// The standard interface, for "Classic UI" links.
export const CLASSIC_URL = ISEVE ? '/?classic=1' : IS4 ? '/store/public/admin/main/view?classic=1' : '/main/?classic=1';
