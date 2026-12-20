import { project, readSource, readTarget, reportFailure, runMigration } from "./productMigration";
import { census } from "./productCensus";

async function main(): Promise<void> {
  const result = await runMigration("census", async (tx) => {
    const source = await readSource(tx);
    return census(source, project(source), await readTarget(tx));
  });
  console.log(JSON.stringify(result, null, 2));
  if (result.differenceCount) process.exitCode = 1;
}

main().catch(reportFailure);
