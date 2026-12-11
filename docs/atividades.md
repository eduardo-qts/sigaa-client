# Atividades e prazos

Provas, tarefas, questionários e enquetes do **SIGAA** e do **Campus Virtual** (Moodle) no
mesmo formato (`Activity`), prontos para criar alertas. O Campus Virtual usa as mesmas
credenciais do SIGAA.

```ts
import { CampusVirtualClient, SigaaClient, sortActivities } from 'sigaa-client';

const credentials = {
  username: process.env.SIGAA_USERNAME!,
  password: process.env.SIGAA_PASSWORD!
};
const sigaa = new SigaaClient();
const campus = new CampusVirtualClient(); // semestre atual

await Promise.all([sigaa.login(credentials), campus.login(credentials)]);
try {
  const results = await Promise.all([sigaa.getActivities(), campus.getActivities()]);
  const activities = sortActivities(results.flatMap((result) => result.activities));
  const failures = results.flatMap((result) => result.failures); // registre: algo mudou

  const now = Date.now();
  for (const activity of activities) {
    if (!activity.dueAt || Date.parse(activity.dueAt) < now || activity.submitted) continue;
    console.log(`${activity.dueAt} [${activity.course.name}] ${activity.title}`);
  }
} finally {
  await Promise.all([sigaa.logout(), campus.logout()]);
}
```

Exemplo completo: [`examples/activities.ts`](../examples/activities.ts).

| Chamada                  | Lê                                                                  |
| ------------------------ | ------------------------------------------------------------------- |
| `sigaa.getActivities()`  | As turmas do período mais recente (`{ period: '2026.1' \| 'all' }`) |
| `course.getActivities()` | Uma turma; devolve `Activity[]` e lança no primeiro erro            |
| `campus.getActivities()` | Todos os cursos do semestre do Campus Virtual                       |
| `sortActivities(list)`   | Ordena por prazo (ou abertura); sem data vão para o fim             |

## O formato `Activity`

| Campo         | Tipo                                                    | Descrição                                                                                                             |
| ------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `source`      | `'sigaa' \| 'campus-virtual'`                           | Sistema de origem                                                                                                     |
| `id`          | `string`                                                | Chave estável e única entre as fontes: use para não repetir alertas                                                   |
| `kind`        | `'exam' \| 'assignment' \| 'quiz' \| 'poll' \| 'other'` | Tipo padronizado                                                                                                      |
| `sourceType`  | `string`                                                | Tipo na origem: `avaliacao`, `tarefa`, `questionario`, `enquete`; no Moodle, o módulo (`assign`, `quiz`, `choice`...) |
| `title`       | `string`                                                | Título em texto simples                                                                                               |
| `description` | `string`                                                | Descrição em texto simples, sem HTML; vazia se a origem não tiver                                                     |
| `course`      | `{ id, code, name }`                                    | Disciplina (veja abaixo)                                                                                              |
| `opensAt?`    | `string` (ISO)                                          | Abertura                                                                                                              |
| `dueAt?`      | `string` (ISO)                                          | Prazo: o momento-limite para o aluno agir                                                                             |
| `closesAt?`   | `string` (ISO)                                          | Encerramento definitivo (data de corte ou fim da prova)                                                               |
| `allDay?`     | `true`                                                  | A origem informa só o dia (as datas valem 00:00)                                                                      |
| `submitted?`  | `boolean`                                               | Se o aluno já enviou/respondeu; ausente quando a origem não informa                                                   |
| `url?`        | `string`                                                | Página da atividade (Campus Virtual)                                                                                  |

Exemplos de `id`: `sigaa:tarefa:12345678` (id interno do SIGAA) e
`campus-virtual:2026_2:4321` (semestre e módulo do Moodle).

`course`: no SIGAA, `id` é o `Course.id` (`2026.2|EMT0061|01`), `code` o código do componente
e `name` o nome da turma. No Campus Virtual, `id` é `semestre:curso` (`2026_2:1234`), `code` o
nome curto do curso (`G100001`) e `name` o nome sem o sufixo ` - Turma: ...`. Para cruzar as
duas fontes, compare `name`.

### Datas

Todas as datas são ISO 8601 no horário de São Paulo **com o deslocamento**
(`2026-12-12T23:59:00-03:00`): `Date.parse(dueAt)` dá o instante certo em qualquer fuso de
máquina. O deslocamento vem do fuso `America/Sao_Paulo` (cobre o horário de verão, se voltar).

| Atividade                   | `opensAt`                     | `dueAt`                                   | `closesAt`            |
| --------------------------- | ----------------------------- | ----------------------------------------- | --------------------- |
| Prova (SIGAA, "Avaliações") | início                        | **início** (o horário que importa)        | fim, se informado     |
| Tarefa (SIGAA)              | início do período de entrega  | fim do período                            | —                     |
| Questionário (SIGAA)        | início                        | fim                                       | —                     |
| Enquete (SIGAA)             | dia da criação                | prazo para votação                        | —                     |
| Tarefa (`assign`)           | envios permitidos a partir de | data de entrega ou a prorrogação do aluno | data limite (corte)   |
| Questionário (`quiz`)       | abertura                      | fechamento                                | —                     |
| Demais módulos do Moodle    | abertura do módulo            | data limite do módulo                     | data de corte (fórum) |

Prova sem hora interpretável no SIGAA ("a combinar") vem com `allDay: true` e 00:00.

### `submitted`

| Origem                 | `true` quando                                                               |
| ---------------------- | --------------------------------------------------------------------------- |
| Tarefa do SIGAA        | Existe o link "Visualizar Tarefa Enviada/Corrigida"                         |
| Tarefa do Moodle       | O envio (do grupo, em tarefa em grupo) está `submitted`; rascunho não conta |
| Questionário do Moodle | Há uma tentativa finalizada                                                 |

Fica ausente em provas, enquetes, questionários do SIGAA, tarefas do Moodle sem envio pela
plataforma e módulos restritos ao aluno.

## Falhas

`getActivities()` devolve `{ activities, failures }`: uma parte que falha vira um
`ActivityFailure` e o resto continua. Sessão expirada (`SessionExpiredError`) e falta de login
(`NotAuthenticatedError`) lançam, porque nada mais funcionaria.

```ts
interface ActivityFailure {
  source: 'sigaa' | 'campus-virtual';
  courseId: string; // como ActivityCourse.id; vazio se a falha não é de uma só disciplina
  section: string; // SIGAA: 'Avaliações', 'Tarefas', 'Questionários', 'Enquetes'
  //                  Campus Virtual: 'contents', 'descriptions:<módulo>', 'status:<id>'
  code: SigaaErrorCode | 'UNKNOWN';
  message: string;
  parser?: string; // função de parsing ou do Moodle que falhou
  structure?: string; // esqueleto da página (SIGAA), sem texto
}
```

Nenhuma falha traz credenciais, token, cookies ou a mensagem original do Moodle (que pode
repetir dados do aluno).

## Custo

- **SIGAA**: quatro requisições por turma, em série (a navegação da turma é serializada).
  Sete turmas levam cerca de 8 s.
- **Campus Virtual**: o login faz três requisições (lista de semestres, token e dados do
  usuário); `getActivities()` faz cerca de três por curso e uma por tarefa ou questionário.
  Um semestre com 7 cursos leva cerca de 2 s.

Para alertas, rode de tempos em tempos (por exemplo, a cada hora), não em laço.

## Campus Virtual

- Cada semestre é um Moodle separado (`/portal/2026_2/`). Sem opções, o login escolhe o
  semestre atual na lista de `https://campusvirtual.ufsj.edu.br/site/`. `period: '2026.1'`
  escolhe outro, e `baseUrl` fixa o endereço sem consultar a lista.
- A leitura usa a API oficial do aplicativo Moodle (serviço `moodle_mobile_app`), não o HTML.
  O token é o mesmo do app: `logout()` só o descarta da memória.
- O servidor não envia o certificado intermediário. A biblioteca o completa sozinha, sem
  desligar a verificação. Detalhes em [Particularidades da UFSJ](ufsj.md#campus-virtual).

## Limitações

- **Questionários do SIGAA**: nenhuma turma da conta validada tinha questionários. A leitura
  segue a estrutura das outras seções (título, início e fim, localizados pelo cabeçalho); se a
  página for diferente, a falha aparece em `failures` com `structure`: abra uma issue.
- O quadro "Minhas atividades" do portal do SIGAA não é usado: ele cobre só de 7 dias atrás a
  15 dias à frente. A leitura vai às seções de cada turma.
- Fóruns do SIGAA e anexos das tarefas não são lidos.
- No Campus Virtual, as descrições vêm de tarefas, questionários, fóruns e enquetes; os demais
  módulos usam a descrição exibida na página do curso, quando houver.
