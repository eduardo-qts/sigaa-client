// Prazos do SIGAA e do Campus Virtual juntos (mesmas credenciais), do mais próximo ao mais distante.
//   SIGAA_USERNAME=... SIGAA_PASSWORD=... pnpm exec tsx examples/activities.ts
import { CampusVirtualClient, SigaaClient, sortActivities } from 'sigaa-client';
import { requireEnv } from './_env.js';

const credentials = {
  username: requireEnv('SIGAA_USERNAME'),
  password: requireEnv('SIGAA_PASSWORD')
};
const sigaa = new SigaaClient();
const campus = new CampusVirtualClient();

await Promise.all([sigaa.login(credentials), campus.login(credentials)]);
try {
  const results = await Promise.all([sigaa.getActivities(), campus.getActivities()]);
  const now = Date.now();
  const upcoming = sortActivities(results.flatMap((result) => result.activities)).filter(
    (activity) => activity.dueAt !== undefined && Date.parse(activity.dueAt) >= now
  );

  for (const activity of upcoming) {
    const status =
      activity.submitted === true ? 'enviada' : activity.submitted === false ? 'PENDENTE' : '';
    console.log(
      `${activity.dueAt} ${activity.kind.padEnd(10)} [${activity.course.name}] ${activity.title} ${status}`
    );
  }
  if (upcoming.length === 0) console.log('Nenhum prazo pela frente.');

  for (const failure of results.flatMap((result) => result.failures)) {
    console.warn(
      `Falha (${failure.source}, ${failure.section}): ${failure.code} ${failure.message}`
    );
  }
} finally {
  await Promise.all([sigaa.logout(), campus.logout()]);
}
