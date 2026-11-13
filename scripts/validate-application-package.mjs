import { readApplicationPackage } from './read-application-package.mjs';

const directories = process.argv.slice(2);
if (!directories.length) {
  console.error('Usage: npm run applications:validate -- <application-package-directory> [...]');
  process.exitCode = 1;
}
for (const directory of directories) {
  try {
    const { parsed } = await readApplicationPackage(directory);
    console.log(
      JSON.stringify({
        directory,
        valid: true,
        key: parsed.definition.key,
        version: parsed.definition.version,
        files: parsed.files.length,
        manifestDigest: parsed.manifestDigest,
        artifactDigest: parsed.artifactDigest
      })
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        directory,
        valid: false,
        code: error.code ?? 'app_package_invalid',
        message: error.message,
        ...(error.path ? { path: error.path } : {}),
        ...(error.issues ? { issues: error.issues } : {})
      })
    );
    process.exitCode = 1;
  }
}
