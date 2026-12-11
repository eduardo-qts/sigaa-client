# Particularidades da UFSJ

Observadas no SIGAA da UFSJ (v4.18.8), com uma conta de aluno de graduação.

## Comportamentos tratados

- **Login** sem CAPTCHA, em `/sigaa/verTelaLogin.do`, formulário `loginForm` (`user.login`, `user.senha`).
- **Links JSF**: o `onclick` pode vir com funções antes do `if (typeof jsfcljs ...)`; o parser procura a chamada `jsfcljs(...)` em qualquer posição.
- **Listagem de turmas**: cabeçalho com `<th>`, sem coluna "Alunos", linhas separadoras de uma célula, e id da turma em `frontEndIdTurma` (token por sessão).
- **Frequência**: a página não informa o máximo de faltas permitido; traz presenças registradas, aulas com registro, aulas pela carga horária e percentuais. Dias "Não Registrada" não entram.
- **Participantes**: legendas "Docentes" e "Discentes"; sem data de matrícula; o campo "Usuário" (CPF) é descartado.
- **Listas vazias**: notícias e arquivos sem itens aparecem como página da turma sem tabela; notas e plano sem dados trazem um aviso (`ul.warning`) na página da turma.
- **Notas**: tabela `tabelaRelatorio`, com tipo de cálculo da unidade em campos ocultos (`S` soma, `P` média ponderada, `A` média aritmética).
- **Download**: `POST` sem chave; o SIGAA responde `301` para `arquivos.ufsj.edu.br`, que recebe `GET` sem cookies.
- **Atividades da turma** (grupo "Atividades" do menu): "Avaliações" (legenda "Datas de Avaliações", hora em texto livre como `13:15 às 15:05` ou `19h`), "Tarefas" (duas linhas por tarefa; período `de 24/03/2026 às 00h00 a 07/04/2026 às 23h59`; o link "Visualizar Tarefa Enviada/Corrigida" só existe depois do envio), "Enquetes" (a coluna "Criado por" traz o CPF do docente e é descartada) e "Questionários". Seção vazia: `p.empty-listing` "Nenhum item foi encontrado". O `id` dos links é o id interno do SIGAA, estável entre sessões.
- **Docente público**: a página `/sigaa/public/docente/portal.jsf?siape=...` devolve a página de erro do próprio SIGAA (por isso não há e-mail na busca).

## Campus Virtual

Observado em dezembro/2026 em `https://campusvirtual.ufsj.edu.br/portal/2026_2/`.

- **Um Moodle (4.0) por semestre**. A lista fica em `/site/` (`select[name="plataforma"]`, com o semestre atual `selected`) e vai até 2021/1. O caminho nem sempre segue o padrão: 2023/1 é `/portal/2023_1n/`. Por isso a biblioteca lê a lista em vez de montar o endereço.
- **Login** pela API do app Moodle: `POST login/token.php` com as credenciais do SIGAA e `service=moodle_mobile_app`. Credencial errada responde `errorcode: invalidlogin`.
- **API REST** (`webservice/rest/server.php`): respostas `application/json` **sem charset** (são UTF-8) e erros como `{ exception, errorcode, message }` com HTTP 200. `invalidtoken` vira `SessionExpiredError`.
- **Datas** em segundos Unix, já com as exceções do aluno; os rótulos vêm traduzidos ("Aberto:", "Vencimento:"), então a biblioteca usa o `dataid`. A data de corte da tarefa só vem em `customdata`.
- **Cadeia TLS incompleta**: o servidor envia só o certificado final (`*.ufsj.edu.br`), sem a intermediária "RNP ICPEdu GR46 OV TLS CA 2025". Navegadores a buscam sozinhos; `curl` e o `fetch` do Node falham (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`). A biblioteca embute essa intermediária (emitida pela GlobalSign Root R46, válida até 19/11/2030, SHA-256 `E1:07:47:D4:…:FF:59:DD`) e a acrescenta às raízes do Node, **sem desligar a verificação**; o SIGAA envia a mesma intermediária na cadeia dele. Se a RNP trocar a intermediária antes de a UFSJ corrigir a cadeia, rode com `NODE_EXTRA_CA_CERTS=<nova-intermediária.pem>` e passe `fetch: globalThis.fetch`.

## Estado de validação

Validado em **integração real, somente leitura**, conta de aluno de graduação, outubro/2026.

| Recurso                                                                | Estado                 |
| ---------------------------------------------------------------------- | ---------------------- |
| Login, logout, credencial inválida                                     | validado em integração |
| Perfil (curso, matrícula, índices, integralização)                     | validado em integração |
| Turmas de todos os períodos                                            | validado em integração |
| Frequência                                                             | validado em integração |
| Notas (parciais e finais)                                              | validado em integração |
| Participantes                                                          | validado em integração |
| Notícias e conteúdo                                                    | validado em integração |
| Aulas                                                                  | validado em integração |
| Plano de curso (com e sem plano)                                       | validado em integração |
| Arquivos e download                                                    | validado em integração |
| Busca de docentes                                                      | validado em integração |
| Chamadas concorrentes em turmas diferentes                             | validado em integração |
| Provas ("Avaliações"), tarefas e enquetes (dezembro/2026)              | validado em integração |
| Questionários do SIGAA (só a seção vazia; nenhum exemplo real)         | **não validado**       |
| Campus Virtual: login, tarefas, questionários, enquetes e envios       | validado em integração |
| Perfis que não abrem no portal do discente (docente, vínculo múltiplo) | **não suportado**      |
| Fóruns do SIGAA, envio de tarefas                                      | **não suportado**      |
| Troca de senha                                                         | **não suportado**      |

Todos os parsers também têm testes unitários com HTML **sintético**.

## Limitações

- O SIGAA pode mudar o HTML sem aviso; nesse caso você recebe `UnexpectedPageError`.
- A intermediária TLS embutida para o Campus Virtual vence em 19/11/2030 (veja acima).
- Não testado com outros perfis (docente, pós-graduação) nem com outros cursos além do validado.
- É uma camada sobre uma interface web: use com moderação e só com a sua conta.
