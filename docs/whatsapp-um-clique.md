# WhatsApp em um clique: o que configurar na Meta

O botão **Conectar WhatsApp** só aparece quando as variáveis abaixo existem na Vercel. Sem elas, o CRM continua
igual, só com a configuração manual.

Os nomes dos menus da Meta mudam com frequência. Se algum não bater, procure pelo nome em inglês.

## 1. Empresa e aplicativo (uma vez)

1. Entre em [business.facebook.com](https://business.facebook.com) e crie (ou use) o portfólio empresarial da sua
   empresa. Ative a **verificação em duas etapas**.
2. Em **Configurações do negócio → Central de segurança**, faça a **verificação da empresa** (CNPJ e documentos).
3. Em [developers.facebook.com](https://developers.facebook.com/apps), crie um app do tipo **Business**, ligado a esse
   portfólio, e adicione o produto **WhatsApp**.
4. Em **Configurações do app → Básico**, preencha ícone, categoria, URL da política de privacidade e instruções de
   exclusão de dados. Anote o **ID do app** e a **chave secreta**.

## 2. Login e janela de cadastro

1. Adicione o produto **Facebook Login for Business**.
2. Em **Settings → Client OAuth settings**, marque como **Yes**: Client OAuth login, Web OAuth login, Enforce HTTPS,
   Embedded Browser OAuth Login, Use Strict Mode e Login with the JavaScript SDK.
3. Em **Allowed domains** e **Valid OAuth redirect URIs**, coloque `https://crmvesk.vercel.app`.
4. Crie uma **Configuration** com a variação **WhatsApp Embedded Signup** e anote o **ID da configuração**.

## 3. Variáveis na Vercel

| Variável | Valor |
| --- | --- |
| `META_APP_ID` | ID do app |
| `META_APP_SECRET` | chave secreta do app |
| `META_ES_CONFIG_ID` | ID da configuração do passo 2 |
| `META_WEBHOOK_VERIFY_TOKEN` | uma senha longa que você inventa |
| `WHATSAPP_WEBHOOK_PUBLIC_URL` | `https://crmvesk.vercel.app` (se ainda não existir) |

Cadastre em **Vercel → Settings → Environment Variables** e faça um novo deploy. Não envie esses valores por chat
nem coloque no repositório.

## 4. Webhook do app

Em **WhatsApp → Configuration**:

- **Callback URL:** `https://crmvesk.vercel.app/api/whatsapp/webhook/meta`
- **Verify token:** o mesmo valor de `META_WEBHOOK_VERIFY_TOKEN`
- **Campos:** `messages`, `smb_message_echoes`, `smb_app_state_sync`, `history`, `account_update`

## 5. Análise do app (App Review)

Peça **acesso avançado** a `whatsapp_business_messaging` e `whatsapp_business_management`. A Meta pede dois vídeos:

1. **Enviar mensagem.** Grave a tela do CRM: abra uma conversa, escreva e envie. Mostre a mensagem chegando no
   WhatsApp do celular.
2. **Criar modelo.** Grave a criação de um modelo de mensagem. O CRM hoje só lista os modelos, então grave no
   Gerenciador do WhatsApp da Meta.

Para gravar antes da aprovação, conecte um número seu: contas com função no app (administrador, desenvolvedor ou
testador) conseguem usar o botão enquanto o app está em desenvolvimento.

Depois de aprovado, confirme no painel que a sua empresa aparece como **Tech Provider**.

## 6. Primeira conexão real (confira antes de oferecer a clientes)

Use um número de teste, **nunca o número principal de atendimento**.

- [ ] A janela da Meta oferece conectar o número que já está no WhatsApp Business (QR code).
- [ ] Mensagem recebida aparece no CRM.
- [ ] Mensagem enviada pelo celular aparece no CRM.
- [ ] Mensagem enviada pelo CRM chega no cliente.
- [ ] Conversas antigas aparecem em **Finalizadas**, sem contar como não lidas.
- [ ] Desconectar pelo celular muda o status no CRM para Desconectado.

## Como funciona depois de conectado

- O número continua no app do celular. Abra o app pelo menos a cada duas semanas, ou a Meta desliga a ligação.
- Conversas de grupo não vêm para o CRM.
- Os contatos da agenda do celular servem só para dar nome às conversas. Nenhum contato é criado no CRM.
- O histórico traz até 6 meses e **aumenta o uso do banco de dados**. Confira o plano do Neon antes de conectar
  números com muitas conversas.
- Deixe a mensagem de boas-vindas (Fluxos) desligada no dia da conexão: quem escrever antes de o histórico
  terminar de chegar pode ser tratado como contato novo.

## Rascunho da política de privacidade

Preencha o que está entre colchetes e peça a revisão de alguém da área jurídica antes de publicar.

> **Política de privacidade do VESK CRM**
>
> O VESK CRM é oferecido por [razão social], CNPJ [número], contato [e-mail].
>
> **Dados que tratamos.** Dados de cadastro dos usuários; contatos, negócios e atividades registrados pelas empresas
> clientes; e, quando a empresa conecta o WhatsApp, as mensagens, arquivos, números de telefone e nomes de contatos
> necessários para exibir e responder as conversas, inclusive o histórico que ela autorizar na conexão.
>
> **Para que usamos.** Somente para prestar o serviço de CRM à empresa cliente. Não vendemos dados nem usamos o
> conteúdo das conversas para publicidade.
>
> **Com quem compartilhamos.** Meta (API oficial do WhatsApp) e os fornecedores de hospedagem e banco de dados
> necessários para operar o serviço.
>
> **Guarda e exclusão.** Os dados ficam armazenados enquanto a conta existir. A empresa pode desconectar o WhatsApp
> a qualquer momento e pedir a exclusão dos dados pelo e-mail [e-mail]; respondemos em até [prazo].
>
> **Direitos do titular.** Acesso, correção e exclusão, conforme a LGPD, pelo mesmo e-mail.
