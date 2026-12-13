# WhatsApp em um clique: o que configurar na Meta

O botão **Conectar WhatsApp** só aparece quando as variáveis abaixo existem na Vercel. Sem elas, o CRM continua
igual, só com a configuração manual.

Os nomes dos menus da Meta mudam com frequência. Se algum não bater, procure pelo nome em inglês.

## 1. Empresa e aplicativo (uma vez)

1. Entre em [business.facebook.com](https://business.facebook.com) e crie (ou use) o portfólio empresarial da sua
   empresa. Ative a **verificação em duas etapas**.
2. Em **Configurações do negócio → Central de segurança**, faça a **verificação da empresa** (CNPJ e documentos).
3. Em [developers.facebook.com](https://developers.facebook.com/apps), crie (ou use) um app com o caso de uso do
   WhatsApp, ligado a esse portfólio. **Não use um app cujo webhook já atende uma conexão manual:** trocar o
   endereço dele faz aquela conta parar de receber mensagens.
4. Em **Configurações do app → Básico**, preencha ícone, categoria, URL da política de privacidade
   (`https://crm.vesk.com.br/privacidade`) e de exclusão de dados
   (`https://crm.vesk.com.br/privacidade#exclusao-de-dados`). Anote o **ID do app** e a **chave secreta**.

## 2. Login e janela de cadastro

1. Em **Casos de uso → WhatsApp → Personalizar → Torne-se um Provedor de Tecnologia**, escolha **Independent Tech
   Provider** e inicie a integração. Sem esse passo, a configuração abaixo só oferece a variação "Geral".
2. Em **Login do Facebook para Empresas → Configurações** (a tela de OAuth do cliente), ligue: login no OAuth do
   cliente, login do OAuth na Web, forçar HTTPS, login no navegador incorporado, modo estrito e SDK do JavaScript.
3. Em **URIs de redirecionamento do OAuth válidos** e **Domínios permitidos para o SDK do JavaScript**, coloque
   `https://crm.vesk.com.br/`.
4. No item **Configurações** abaixo de "Início rápido", crie uma configuração:
   - variação **Cadastro incorporado do WhatsApp**;
   - produto **WhatsApp Cloud API**;
   - token que expira **Nunca** (não use o modelo pronto de 60 dias);
   - ativo **Contas do WhatsApp**;
   - permissões `whatsapp_business_management` e `whatsapp_business_messaging`.

   Anote o **ID da configuração**.

## 3. Variáveis na Vercel

| Variável | Valor |
| --- | --- |
| `META_APP_ID` | ID do app |
| `META_APP_SECRET` | chave secreta do app |
| `META_ES_CONFIG_ID` | ID da configuração do passo 2 |
| `META_WEBHOOK_VERIFY_TOKEN` | uma senha longa que você inventa |
| `WHATSAPP_WEBHOOK_PUBLIC_URL` | `https://crm.vesk.com.br` (se já existir, não altere) |

Cadastre em **Vercel → Settings → Environment Variables** e faça um novo deploy. Não envie a chave secreta por chat
nem coloque no repositório.

## 4. Webhook do app

Em **Casos de uso → WhatsApp → Personalizar → Etapa 2 → Configurar webhooks**:

- **URL de callback:** `https://crm.vesk.com.br/api/whatsapp/webhook/meta`
- **Verificar token:** o mesmo valor de `META_WEBHOOK_VERIFY_TOKEN`
- **Campos:** `messages`, `smb_message_echoes`, `smb_app_state_sync`, `history`, `account_update`

## 5. Publicar o app

Publique o app (menu **Publicar**). **Enquanto ele não estiver publicado, a Meta não entrega mensagens reais**, nem
as de administradores e testadores. Publique antes de conectar qualquer número: o histórico só pode ser importado
uma vez.

## 6. Análise do app (App Review)

Peça **acesso avançado** a `whatsapp_business_messaging` e `whatsapp_business_management`. A Meta pede dois vídeos:

1. **Enviar mensagem.** Grave a tela do CRM: abra uma conversa, escreva e envie. Mostre a mensagem chegando no
   WhatsApp do celular.
2. **Criar modelo.** Grave a criação de um modelo de mensagem. O CRM hoje só lista os modelos, então grave no
   Gerenciador do WhatsApp da Meta.

**Antes da aprovação não dá para conectar um número que está no aplicativo WhatsApp Business:** a Meta recusa com o
erro `#3441107`. Para gravar os vídeos, conecte pelo botão um número que não esteja em nenhum WhatsApp (chip novo ou
telefone fixo), com uma conta que tenha função no app (administrador, desenvolvedor ou testador). Não apague a conta
do aplicativo para contornar o erro: as conversas do celular podem se perder.

Depois de aprovado, confirme no painel que a sua empresa aparece como **Tech Provider**.

## 7. Primeira conexão real (confira antes de oferecer a clientes)

Use um número de teste, **nunca o número principal de atendimento**.

- [ ] Faça um backup das conversas no celular.
- [ ] Depois de informar o número, a Meta pede a confirmação dentro do WhatsApp Business (não um código por SMS).
- [ ] Mensagem recebida aparece no CRM.
- [ ] Mensagem enviada pelo celular aparece no CRM.
- [ ] Mensagem enviada pelo CRM chega no cliente.
- [ ] Conversas antigas aparecem em **Finalizadas**, sem contar como não lidas.
- [ ] Desconectar pelo celular muda o status no CRM para Desconectado.

## Como funciona depois de conectado

- O número continua no app do celular. Abra o app pelo menos a cada duas semanas, ou a Meta desliga a ligação.
- Conversas de grupo não vêm para o CRM.
- No celular, as listas de transmissão ficam só para leitura; mensagens temporárias, visualização única e
  localização em tempo real deixam de funcionar nas conversas individuais; WhatsApp Web e computador são
  desconectados (o programa para Windows não volta). A tela do botão avisa disso.
- O CRM só registra um número na API quando a Meta afirma que ele não está no aplicativo. Na dúvida, avisa e não
  registra, para não tirar o número do celular.
- Os contatos da agenda do celular servem só para dar nome às conversas. Nenhum contato é criado no CRM.
- O histórico traz até 6 meses e **aumenta o uso do banco de dados**. Confira o plano do Neon antes de conectar
  números com muitas conversas.
- Deixe a mensagem de boas-vindas (Fluxos) desligada no dia da conexão: quem escrever antes de o histórico
  terminar de chegar pode ser tratado como contato novo.

## Política de privacidade

A página pública está em `public/privacidade.html` (https://crm.vesk.com.br/privacidade). Ela promete excluir dados
em até 30 dias após um pedido em comercial@vesk.com.br. Hoje essa exclusão é **manual** e precisa incluir a cópia de
recuperação (tabela `deleted_records`). Ao mudar prazos de retenção ou fornecedores, atualize a página.
