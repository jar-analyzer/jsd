export function collectClasses(inputs, unzip) {
  const files = new Map();
  let metadata = 0;
  let resources = 0;
  const add = (name, bytes) => {
    if (!/\.(class|jar|war|zip)$/i.test(name)) return;
    const path = name
      .replaceAll('\\', '/')
      .replace(/^\/+/, '')
      .replace(/\.class$/i, '.class');
    if (files.has(path)) throw new Error(`DUPLICATE: ${path}`);
    files.set(path, bytes);
  };
  for (const input of inputs) {
    if (/\.(jar|war|zip)$/i.test(input.name)) {
      const entries = unzip(input.bytes, {
        filter(entry) {
          if (/\.(class|jar|war|zip)$/i.test(entry.name)) return true;
          if (/^META-INF\/(MANIFEST\.MF|maven\/.+\/pom\.(xml|properties))$/i.test(entry.name))
            metadata++;
          else if (!entry.name.endsWith('/')) resources++;
          return false;
        },
      });
      for (const [name, bytes] of Object.entries(entries)) add(name, bytes);
    } else if (/\.class$/i.test(input.name)) add(input.name.split(/[\\/]/).pop(), input.bytes);
  }
  if (!files.size) {
    if (metadata && !resources) throw new Error(`METADATA_ONLY:${metadata}`);
    throw new Error('NO_CLASSES');
  }
  return [...files];
}
