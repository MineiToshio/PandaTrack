import { prisma, project, readSource, readTarget, reportFailure, transactionOptions } from "./productMigration";
import { census } from "./productCensus";

async function main(): Promise<void> {
  const result = await prisma.$transaction(async (tx) => {
    const source = await readSource(tx);
    return census(source, project(source), await readTarget(tx));
  }, transactionOptions);
  console.log(JSON.stringify(result, null, 2));
  if (result.differenceCount) process.exitCode = 1;
}

main()
  .catch(reportFailure)
  .finally(() => prisma.$disconnect());
