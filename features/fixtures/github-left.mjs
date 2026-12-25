// Preloaded in the actual command, with the network replaced before its first import: each call is answered with what
// GITHUB_GIVES names (docs/design/journal/445.md).
const given = process.env.GITHUB_GIVES;
globalThis.fetch = async () => {
  if (given === 'nothing') throw TypeError('fetch failed');
  if (given === 'a page') return new Response('<html>');
  const [, status, message] = /^([0-9]{3}) ?(.*)$/.exec(given);
  return Response.json({ message }, { status: Number(status) });
};
