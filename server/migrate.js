import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import pool from './db.js';
import { ensureAccountSetup } from './services/accountService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const stageMap = {
  prospeccao: { titulo: 'Prospecção', cor: '#7a7880', pos: 0 },
  qualificacao: { titulo: 'Qualificação', cor: '#378add', pos: 1 },
  proposta: { titulo: 'Proposta', cor: '#ef9f27', pos: 2 },
  negociacao: { titulo: 'Negociação', cor: '#4ab3b8', pos: 3 },
  fechado: { titulo: 'Fechado', cor: '#4caf82', pos: 4 },
};

async function tableExists(table) {
  const [rows] = await pool.query(
    `SELECT COUNT(*)::int AS c FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ?`,
    [table]
  );
  return Number(rows[0]?.c) > 0;
}

function splitSqlStatements(fileSql) {
  const withoutComments = fileSql.replace(/--[^\n]*/g, '');
  return withoutComments
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

async function applyBaseSchema() {
  const schemaPath = path.join(__dirname, 'schema.pg.sql');
  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Arquivo de schema não encontrado: ${schemaPath}`);
  }
  const schema = fs.readFileSync(schemaPath, 'utf8');
  const statements = splitSqlStatements(schema);
  for (const statement of statements) {
    await pool.query(statement);
  }
}

async function ensureDefaultPipelinesForUsers() {
  const [users] = await pool.query('SELECT id AS user_id FROM users');
  for (const row of users) {
    const userId = row.user_id;
    const [existing] = await pool.query('SELECT id FROM pipelines WHERE user_id = ? LIMIT 1', [userId]);
    let pipelineId = existing[0]?.id;

    if (!pipelineId) {
      const [ins] = await pool.query('INSERT INTO pipelines (user_id, nome, is_default) VALUES (?, ?, TRUE)', [
        userId,
        'Funil padrão',
      ]);
      pipelineId = ins.insertId;
    }

    const [stageCount] = await pool.query(
      'SELECT COUNT(*)::int AS c FROM pipeline_stages WHERE user_id = ? AND pipeline_id = ?',
      [userId, pipelineId]
    );

    if (Number(stageCount[0]?.c) === 0) {
      for (const [key, meta] of Object.entries(stageMap)) {
        await pool.query(
          'INSERT INTO pipeline_stages (user_id, pipeline_id, stage_key, titulo, cor, pos) VALUES (?, ?, ?, ?, ?, ?)',
          [userId, pipelineId, key, meta.titulo, meta.cor, meta.pos]
        );
      }
    }

    await pool.query(
      'UPDATE deals SET pipeline_id = ? WHERE user_id = ? AND (pipeline_id IS NULL OR pipeline_id = 0)',
      [pipelineId, userId]
    );
  }
}

async function seedAdminIfNeeded() {
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) return;

  const [rows] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
  if (rows.length > 0) return;

  const hash = await bcrypt.hash(password, 10);
  await pool.query('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)', [
    'Administrador',
    email,
    hash,
    'admin',
  ]);
  console.log(`Admin seed criado: ${email}`);
}

// As migrações são idempotentes, mas rodavam (dezenas de consultas) em todo cold start da função.
// Agora guardamos uma impressão digital do esquema/migrações no banco e só reexecutamos quando ela muda.
// FORCE_MIGRATIONS=true força a execução (ex.: para reaplicar a promoção automática de administrador).
function schemaFingerprint() {
  const files = ['migrate.js', 'schema.pg.sql'].map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8'));
  return crypto
    .createHash('sha1')
    .update(files.join('\n--\n'))
    .update(String(Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD)))
    .digest('hex');
}

export async function runMigrations() {
  const fingerprint = schemaFingerprint();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key VARCHAR(64) PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  const [rows] = await pool.query("SELECT value FROM app_meta WHERE key = 'schema_fingerprint'");
  if (process.env.FORCE_MIGRATIONS !== 'true' && rows[0]?.value === fingerprint) return;

  await runAllMigrations();

  await pool.query(
    `INSERT INTO app_meta (key, value) VALUES ('schema_fingerprint', ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [fingerprint]
  );
}

async function runAllMigrations() {
  if (!(await tableExists('users'))) {
    await applyBaseSchema();
    if (!(await tableExists('users'))) {
      throw new Error('Schema não foi aplicado (tabela users ausente).');
    }
    console.log('Migration: schema PostgreSQL aplicado');
  }

  if (await tableExists('pipelines')) {
    await ensureDefaultPipelinesForUsers();
  }

  await migrateWhatsappMetaColumns();
  await migrateWhatsappWebhookLogs();
  await migratePushSubscriptions();
  await migrateDispatchGroups();
  await migrateScrapingSeen();
  await migrateProposalTemplates();
  await migrateProposalTemplateFields();
  await migrateProposalEmailTracking();
  await migrateWhatsappChatUi();
  await migrateWhatsappMessageError();
  await migrateWhatsappMessageReaction();
  await migrateWhatsappButtonWidgets();
  await migrateWhatsappWidgetPipeline();
  await migrateContactFormWidgets();
  await migrateContactFormFailedSubmissions();
  await migrateDealsContactId();
  await migrateContactsSite();
  await migrateUsersActive();
  await migrateEnsureAdminUser();
  await migrateWhatsappWabaId();
  await migrateWhatsappEmbedded();
  await migrateAccounts();
  await migrateRateLimits();
  await migrateDeletedRecords();
  await migrateIndexes();
  await migrateChatNotesAndQuickReplies();
  await migrateActivityCalendar();
  await migrateReminders();
  await migrateGoogleCalendar();
  await migrateDispatchGroupOwners();
  await migrateWidgetLeadOwners();
  await migrateRecordOwners();
  await migrateInvites();
  await migrateWhatsappChatAssignee();
  await migrateAutomationSettings();
  await migrateSiteAnalytics();
  await migrateWhatsappChatPins();
  await seedAdminIfNeeded();
  await migrateAccessProfiles();
  console.log('Migration concluída.');
}

// Dono de cada registro: usuários comuns só enxergam o que criaram. Registros antigos ficam sem dono (só administradores).
async function migrateRecordOwners() {
  for (const table of ['companies', 'contacts', 'deals', 'activities', 'emails', 'proposals']) {
    if (!(await tableExists(table))) continue;
    await pool.query(
      `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS created_by INT REFERENCES users(id) ON DELETE SET NULL`
    );
  }
}

// Agenda: data e hora reais (UTC), duração, local, link de vídeo, responsável e vínculo com negócio.
// A coluna antiga `quando` (texto livre) continua existindo para as atividades já cadastradas.
async function migrateActivityCalendar() {
  if (!(await tableExists('activities'))) return;
  const columns = [
    'start_at TIMESTAMPTZ',
    'end_at TIMESTAMPTZ',
    'all_day BOOLEAN DEFAULT FALSE',
    "descricao TEXT DEFAULT ''",
    "local VARCHAR(255) DEFAULT ''",
    "link VARCHAR(512) DEFAULT ''",
    "prioridade VARCHAR(10) DEFAULT 'Média'",
    'deal_id INT REFERENCES deals(id) ON DELETE SET NULL',
    'assigned_to INT REFERENCES users(id) ON DELETE SET NULL',
    'completed_at TIMESTAMPTZ',
  ];
  for (const column of columns) {
    await pool.query(`ALTER TABLE activities ADD COLUMN IF NOT EXISTS ${column}`);
  }
  await pool.query('CREATE INDEX IF NOT EXISTS idx_activities_start ON activities(user_id, start_at)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_activities_assigned ON activities(assigned_to)');
}

// Google Agenda: vínculo de cada atividade com o evento remoto, convidados e a conta Google de cada usuário.
async function migrateGoogleCalendar() {
  if (await tableExists('activities')) {
    const columns = [
      'google_event_id VARCHAR(255)',
      'google_etag VARCHAR(255)',
      'google_owner_id INT',
      'google_html_link VARCHAR(512)',
      "attendees TEXT DEFAULT ''",
      "attendee_responses TEXT DEFAULT ''",
    ];
    for (const column of columns) {
      await pool.query(`ALTER TABLE activities ADD COLUMN IF NOT EXISTS ${column}`);
    }
    await pool.query(
      'CREATE INDEX IF NOT EXISTS idx_activities_google_event ON activities(google_owner_id, google_event_id)'
    );
  }
  if (await tableExists('users')) {
    await pool.query(`CREATE TABLE IF NOT EXISTS google_accounts (
      user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email VARCHAR(255) NOT NULL DEFAULT '',
      refresh_token_enc TEXT NOT NULL,
      access_token_enc TEXT,
      access_expires_at TIMESTAMPTZ,
      scope TEXT DEFAULT '',
      calendar_id VARCHAR(255) DEFAULT 'primary',
      sync_token TEXT,
      last_synced_at TIMESTAMPTZ,
      import_events BOOLEAN DEFAULT FALSE,
      connected_at TIMESTAMPTZ DEFAULT NOW()
    )`);
  }
}

// Lembretes da Agenda: antecedência por atividade, marca de "já avisado", feed de notificações e preferência
// de lembrete por e-mail.
async function migrateReminders() {
  if (await tableExists('activities')) {
    await pool.query('ALTER TABLE activities ADD COLUMN IF NOT EXISTS remind_minutes INT');
    await pool.query('ALTER TABLE activities ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ');
    await pool.query(
      'CREATE INDEX IF NOT EXISTS idx_activities_due_reminder ON activities(start_at) WHERE reminded_at IS NULL AND remind_minutes IS NOT NULL'
    );
  }
  if (await tableExists('users')) {
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS remind_email BOOLEAN DEFAULT FALSE');
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      account_id INT,
      type VARCHAR(30) NOT NULL DEFAULT 'reminder',
      title VARCHAR(200) NOT NULL,
      body TEXT DEFAULT '',
      url VARCHAR(255) DEFAULT '',
      ref_id INT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      read_at TIMESTAMPTZ
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, created_at DESC)');
}

// Notas internas e eventos da conversa (kind = 'note' | 'event') e respostas rápidas da equipe.
async function migrateChatNotesAndQuickReplies() {
  if (await tableExists('whatsapp_messages')) {
    await pool.query(`ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS kind VARCHAR(12) DEFAULT 'message'`);
    await pool.query(
      'ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS author_id INT REFERENCES users(id) ON DELETE SET NULL'
    );
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS quick_replies (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      shortcut VARCHAR(40) NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (user_id, shortcut)
    )
  `);
}

// Índices das consultas por workspace/dono (listas do CRM e busca paginada de contatos).
async function migrateIndexes() {
  const indexes = [
    ['idx_contacts_owner', 'contacts', 'user_id, created_by, id DESC'],
    ['idx_contacts_tipo', 'contacts', 'user_id, tipo'],
    ['idx_deals_owner', 'deals', 'user_id, created_by'],
    ['idx_deals_contact', 'deals', 'contact_id'],
    ['idx_activities_owner', 'activities', 'user_id, created_by'],
    ['idx_emails_owner', 'emails', 'user_id, created_by'],
    ['idx_proposals_owner', 'proposals', 'user_id, created_by'],
  ];
  for (const [name, table, columns] of indexes) {
    if (!(await tableExists(table))) continue;
    await pool.query(`CREATE INDEX IF NOT EXISTS ${name} ON ${table}(${columns})`);
  }
}

// Cópia das linhas excluídas (contatos, negócios, e-mails...) para recuperação manual.
async function migrateDeletedRecords() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS deleted_records (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL,
      table_name VARCHAR(40) NOT NULL,
      record_id INT NOT NULL,
      data JSONB NOT NULL,
      deleted_by INT,
      deleted_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_deleted_records_user ON deleted_records(user_id, deleted_at)');
}

// Responsável pelos leads captados por cada botão/formulário (fixo ou rodízio). Sem configuração, o lead fica
// sem dono e só administradores o veem.
async function migrateWidgetLeadOwners() {
  for (const table of ['whatsapp_button_widgets', 'contact_form_widgets']) {
    if (!(await tableExists(table))) continue;
    await pool.query(
      `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS owner_user_id INT REFERENCES users(id) ON DELETE SET NULL`
    );
    await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS owner_round_robin BOOLEAN DEFAULT FALSE`);
  }
}

// Grupos de disparo passam a ter dono: usuário comum só enxerga e edita os próprios.
async function migrateDispatchGroupOwners() {
  if (!(await tableExists('whatsapp_dispatch_groups'))) return;
  await pool.query(
    'ALTER TABLE whatsapp_dispatch_groups ADD COLUMN IF NOT EXISTS created_by INT REFERENCES users(id) ON DELETE SET NULL'
  );
}

async function migrateRateLimits() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS rate_limits (
      key VARCHAR(200) NOT NULL,
      window_start BIGINT NOT NULL,
      hits INT NOT NULL DEFAULT 0,
      PRIMARY KEY (key, window_start)
    )
  `);
}

async function migrateAccounts() {
  if (!(await tableExists('users'))) return;
  await pool.query(
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS account_id INT REFERENCES users(id) ON DELETE CASCADE`
  );
  await pool.query('CREATE INDEX IF NOT EXISTS idx_users_account ON users(account_id)');
}

async function migrateAutomationSettings() {
  if (await tableExists('automation_settings')) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS automation_settings (
      account_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      welcome_message_enabled BOOLEAN DEFAULT FALSE,
      welcome_message_text TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
}

async function migrateWhatsappChatAssignee() {
  if (!(await tableExists('whatsapp_chats'))) return;
  await pool.query(
    `ALTER TABLE whatsapp_chats ADD COLUMN IF NOT EXISTS assigned_to INT REFERENCES users(id) ON DELETE SET NULL`
  );
  await pool.query('CREATE INDEX IF NOT EXISTS idx_wa_chats_assigned ON whatsapp_chats(assigned_to)');
}

async function migrateInvites() {
  if (await tableExists('invites')) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS invites (
      id SERIAL PRIMARY KEY,
      account_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      invited_by INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(160) NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
      token VARCHAR(128) UNIQUE NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
      expires_at TIMESTAMPTZ NOT NULL,
      accepted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_invites_account ON invites(account_id)');
}

async function migrateUsersActive() {
  if (!(await tableExists('users'))) return;
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN DEFAULT TRUE`);
  await pool.query(`UPDATE users SET active = TRUE WHERE active IS NULL`);
}

async function migrateWhatsappWabaId() {
  if (!(await tableExists('whatsapp_settings'))) return;
  await pool.query(`ALTER TABLE whatsapp_settings ADD COLUMN IF NOT EXISTS waba_id VARCHAR(64) DEFAULT ''`);
  await pool.query(`ALTER TABLE whatsapp_settings ADD COLUMN IF NOT EXISTS meta_app_id VARCHAR(64) DEFAULT ''`);
}

// Conexão em um clique (app do CRM na Meta) e número que continua no app do celular.
async function migrateWhatsappEmbedded() {
  if (!(await tableExists('whatsapp_settings'))) return;
  for (const column of [
    "connection_method VARCHAR(20) DEFAULT 'manual'",
    'coexistence BOOLEAN DEFAULT FALSE',
    "sync_contacts_request_id VARCHAR(120) DEFAULT ''",
    "sync_history_request_id VARCHAR(120) DEFAULT ''",
  ]) {
    await pool.query(`ALTER TABLE whatsapp_settings ADD COLUMN IF NOT EXISTS ${column}`);
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_phone_contacts (
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      phone VARCHAR(32) NOT NULL,
      name VARCHAR(160) NOT NULL,
      PRIMARY KEY (user_id, phone)
    )
  `);
}

async function migrateEnsureAdminUser() {
  if (!(await tableExists('users'))) return;

  const [adminRows] = await pool.query(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`);
  if (adminRows.length > 0) return;

  const [users] = await pool.query(`SELECT id FROM users ORDER BY id ASC LIMIT 1`);
  if (users.length === 0) return;

  await pool.query(`UPDATE users SET role = 'admin' WHERE id = ?`, [users[0].id]);
  console.log(`Migration: usuário #${users[0].id} promovido a administrador (nenhum admin existia)`);
}

async function migrateWhatsappMetaColumns() {
  if (!(await tableExists('whatsapp_settings'))) return;

  await pool.query(
    `ALTER TABLE whatsapp_settings ADD COLUMN IF NOT EXISTS provider VARCHAR(32) DEFAULT 'evolution'`
  );
  await pool.query(
    `ALTER TABLE whatsapp_settings ADD COLUMN IF NOT EXISTS app_secret VARCHAR(255) DEFAULT ''`
  );
  try {
    await pool.query(`ALTER TABLE whatsapp_settings ALTER COLUMN base_url DROP NOT NULL`);
  } catch {
    /* coluna já opcional */
  }
  try {
    await pool.query(`ALTER TABLE whatsapp_settings ALTER COLUMN api_key TYPE VARCHAR(512)`);
  } catch {
    /* tipo já ampliado */
  }
}

async function migrateWhatsappChatUi() {
  if (await tableExists('whatsapp_messages')) {
    await pool.query(
      `ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT ''`
    );
  }
  if (await tableExists('whatsapp_chats')) {
    await pool.query(
      `ALTER TABLE whatsapp_chats ADD COLUMN IF NOT EXISTS attendance_status VARCHAR(20) DEFAULT 'open'`
    );
  }
}

async function migrateWhatsappMessageError() {
  if (!(await tableExists('whatsapp_messages'))) return;
  await pool.query(
    `ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS error_message VARCHAR(500) DEFAULT ''`
  );
}

async function migrateWhatsappMessageReaction() {
  if (!(await tableExists('whatsapp_messages'))) return;
  await pool.query(`ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS reaction VARCHAR(32) DEFAULT ''`);
}

async function migrateWhatsappWebhookLogs() {
  if (await tableExists('whatsapp_webhook_logs')) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_webhook_logs (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_type VARCHAR(64) DEFAULT '',
      payload TEXT DEFAULT '',
      processed INT DEFAULT 0,
      error TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_wa_webhook_logs_user ON whatsapp_webhook_logs(user_id)');
}

async function migratePushSubscriptions() {
  if (await tableExists('push_subscriptions')) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (user_id, endpoint)
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id)');
}

async function migrateProposalTemplates() {
  if (await tableExists('proposal_templates')) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS proposal_templates (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      nome VARCHAR(200) NOT NULL,
      descricao VARCHAR(500) DEFAULT '',
      file_url TEXT NOT NULL,
      file_name VARCHAR(255) DEFAULT '',
      mime_type VARCHAR(120) DEFAULT '',
      file_size INT DEFAULT 0,
      fields JSONB DEFAULT '[]',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_proposal_templates_user ON proposal_templates(user_id)');
}

async function migrateProposalTemplateFields() {
  if (!(await tableExists('proposal_templates'))) return;
  await pool.query(`ALTER TABLE proposal_templates ADD COLUMN IF NOT EXISTS fields JSONB DEFAULT '[]'`);

  if (!(await tableExists('proposals'))) return;
  await pool.query(
    `ALTER TABLE proposals ADD COLUMN IF NOT EXISTS template_id INT REFERENCES proposal_templates(id) ON DELETE SET NULL`
  );
  await pool.query(`ALTER TABLE proposals ADD COLUMN IF NOT EXISTS field_values JSONB DEFAULT '{}'`);
}

async function migrateProposalEmailTracking() {
  if (!(await tableExists('proposals'))) return;
  await pool.query(`ALTER TABLE proposals ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ`);
}

// Conversas fixadas: cada pessoa da equipe fixa as suas, sem mexer na tabela de conversas.
// Empresa (nome do workspace), perfis de acesso por empresa, redefinição de senha e último acesso.
// Só cria tabelas/colunas novas: nenhum dado existente é apagado. Cada conta ganha os perfis padrão e cada
// usuário recebe o perfil equivalente ao papel antigo (admin -> Administrador, user -> Vendedor).
async function migrateAccessProfiles() {
  if (!(await tableExists('users'))) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS workspaces (
      account_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS access_profiles (
      id SERIAL PRIMARY KEY,
      account_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(60) NOT NULL,
      description VARCHAR(200) NOT NULL DEFAULT '',
      permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
      system_key VARCHAR(20),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_access_profiles_account ON access_profiles(account_id)');
  await pool.query(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_access_profiles_system ON access_profiles(account_id, system_key) WHERE system_key IS NOT NULL'
  );
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_id INT REFERENCES access_profiles(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_users_profile ON users(profile_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(LOWER(email))');
  if (await tableExists('invites')) {
    await pool.query(
      'ALTER TABLE invites ADD COLUMN IF NOT EXISTS profile_id INT REFERENCES access_profiles(id) ON DELETE SET NULL'
    );
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash VARCHAR(64) UNIQUE NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id)');

  const [owners] = await pool.query('SELECT id FROM users WHERE account_id IS NULL ORDER BY id');
  for (const owner of owners) {
    await ensureAccountSetup(Number(owner.id));
  }
}

async function migrateWhatsappChatPins() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_chat_pins (
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chat_id INT NOT NULL REFERENCES whatsapp_chats(id) ON DELETE CASCADE,
      pinned_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (user_id, chat_id)
    )
  `);
}

async function migrateDispatchGroups() {
  if (await tableExists('whatsapp_dispatch_groups')) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_dispatch_groups (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_dispatch_group_members (
      group_id INT NOT NULL REFERENCES whatsapp_dispatch_groups(id) ON DELETE CASCADE,
      contact_id INT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      PRIMARY KEY (group_id, contact_id)
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_dispatch_groups_user ON whatsapp_dispatch_groups(user_id)');
}

async function migrateScrapingSeen() {
  if (await tableExists('scraping_seen')) {
    // A deduplicação passou a ser global por usuário (qualquer termo): consulta por result_key.
    await pool.query('CREATE INDEX IF NOT EXISTS idx_scraping_seen_user_key ON scraping_seen(user_id, result_key)');
    return;
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS scraping_seen (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      term VARCHAR(255) NOT NULL,
      result_key VARCHAR(512) NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (user_id, term, result_key)
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_scraping_seen_user_term ON scraping_seen(user_id, term)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_scraping_seen_user_key ON scraping_seen(user_id, result_key)');
}

async function migrateWhatsappButtonWidgets() {
  if (await tableExists('whatsapp_button_widgets')) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_button_widgets (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      site_url VARCHAR(512) NOT NULL,
      site_name VARCHAR(160) DEFAULT '',
      phone VARCHAR(32) NOT NULL,
      monitor_code VARCHAR(64) UNIQUE NOT NULL,
      message TEXT DEFAULT '',
      active BOOLEAN DEFAULT TRUE,
      page_views INT DEFAULT 0,
      button_clicks INT DEFAULT 0,
      last_seen_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_wa_button_user ON whatsapp_button_widgets(user_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_wa_button_code ON whatsapp_button_widgets(monitor_code)');
}

async function migrateWhatsappWidgetPipeline() {
  if (!(await tableExists('whatsapp_button_widgets'))) return;

  await pool.query(
    `ALTER TABLE whatsapp_button_widgets ADD COLUMN IF NOT EXISTS pipeline_id INT REFERENCES pipelines(id) ON DELETE SET NULL`
  );
  await pool.query(
    `ALTER TABLE whatsapp_button_widgets ADD COLUMN IF NOT EXISTS stage_key VARCHAR(64) DEFAULT 'prospeccao'`
  );
  await pool.query(
    `ALTER TABLE whatsapp_button_widgets ADD COLUMN IF NOT EXISTS use_form BOOLEAN DEFAULT TRUE`
  );
}

async function migrateContactFormWidgets() {
  if (await tableExists('contact_form_widgets')) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS contact_form_widgets (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      site_url VARCHAR(512) NOT NULL,
      site_name VARCHAR(160) DEFAULT '',
      monitor_code VARCHAR(64) UNIQUE NOT NULL,
      form_selector VARCHAR(255) DEFAULT 'form',
      field_mappings JSONB DEFAULT '[]'::jsonb,
      pipeline_id INT REFERENCES pipelines(id) ON DELETE SET NULL,
      stage_key VARCHAR(64) DEFAULT 'prospeccao',
      active BOOLEAN DEFAULT TRUE,
      page_views INT DEFAULT 0,
      form_submissions INT DEFAULT 0,
      last_seen_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_contact_form_user ON contact_form_widgets(user_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_contact_form_code ON contact_form_widgets(monitor_code)');
}

// Envios do formulário do site que falharam: guarda o corpo original para o lead não se perder.
async function migrateContactFormFailedSubmissions() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS contact_form_failed_submissions (
      id SERIAL PRIMARY KEY,
      monitor_code VARCHAR(64) NOT NULL,
      payload TEXT,
      error_message TEXT,
      user_agent VARCHAR(512) DEFAULT '',
      referer VARCHAR(512) DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(
    'CREATE INDEX IF NOT EXISTS idx_contact_form_failed_code ON contact_form_failed_submissions(monitor_code)'
  );
}

// Monitoramento dos sites: um registro por site (host) da conta, uma linha por visita (sessão) e os eventos
// de cada visita (páginas, cliques com posição para o mapa de calor, rolagem, formulários e contatos).
async function migrateSiteAnalytics() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_analytics_sites (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      host VARCHAR(255) NOT NULL,
      site_url VARCHAR(512) NOT NULL,
      site_name VARCHAR(160) DEFAULT '',
      monitor_code VARCHAR(64) UNIQUE NOT NULL,
      active BOOLEAN DEFAULT TRUE,
      last_seen_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (user_id, host)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_sessions (
      id BIGSERIAL PRIMARY KEY,
      site_id INT NOT NULL REFERENCES site_analytics_sites(id) ON DELETE CASCADE,
      session_key VARCHAR(40) NOT NULL,
      visitor_key VARCHAR(40) NOT NULL,
      is_new_visitor BOOLEAN DEFAULT FALSE,
      started_at TIMESTAMPTZ DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ DEFAULT NOW(),
      landing_path VARCHAR(300) DEFAULT '',
      exit_path VARCHAR(300) DEFAULT '',
      referrer_host VARCHAR(255) DEFAULT '',
      source VARCHAR(80) DEFAULT '',
      medium VARCHAR(24) DEFAULT '',
      campaign VARCHAR(120) DEFAULT '',
      device VARCHAR(12) DEFAULT '',
      browser VARCHAR(40) DEFAULT '',
      os VARCHAR(24) DEFAULT '',
      country VARCHAR(2) DEFAULT '',
      region VARCHAR(8) DEFAULT '',
      city VARCHAR(80) DEFAULT '',
      pageviews INT DEFAULT 0,
      events INT DEFAULT 0,
      duration_sec INT DEFAULT 0,
      max_scroll INT DEFAULT 0,
      form_started BOOLEAN DEFAULT FALSE,
      whatsapp_opened BOOLEAN DEFAULT FALSE,
      converted_form BOOLEAN DEFAULT FALSE,
      converted_whatsapp BOOLEAN DEFAULT FALSE,
      converted_phone BOOLEAN DEFAULT FALSE,
      converted_at TIMESTAMPTZ,
      UNIQUE (site_id, session_key)
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_site_sessions_site_start ON site_sessions(site_id, started_at)');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_events (
      id BIGSERIAL PRIMARY KEY,
      site_id INT NOT NULL REFERENCES site_analytics_sites(id) ON DELETE CASCADE,
      session_id BIGINT NOT NULL REFERENCES site_sessions(id) ON DELETE CASCADE,
      type VARCHAR(24) NOT NULL,
      path VARCHAR(300) DEFAULT '',
      label VARCHAR(160) DEFAULT '',
      href VARCHAR(400) DEFAULT '',
      kind VARCHAR(12) DEFAULT '',
      x REAL,
      y INT,
      page_h INT,
      vw INT,
      scroll_pct INT,
      time_ms INT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_site_events_site_type_time ON site_events(site_id, type, created_at)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_site_events_session ON site_events(session_id)');
}

async function migrateContactsSite() {
  if (!(await tableExists('contacts'))) return;
  await pool.query(`ALTER TABLE contacts ADD COLUMN IF NOT EXISTS site VARCHAR(512) DEFAULT ''`);
}

async function migrateDealsContactId() {
  if (!(await tableExists('deals'))) return;

  await pool.query(
    `ALTER TABLE deals ADD COLUMN IF NOT EXISTS contact_id INT REFERENCES contacts(id) ON DELETE SET NULL`
  );

  try {
    await pool.query(`
      UPDATE deals d
      SET contact_id = c.id
      FROM contacts c
      WHERE d.contact_id IS NULL
        AND d.user_id = c.user_id
        AND d.titulo = c.nome
        AND c.ultima_interacao LIKE 'Lead via botão WhatsApp%'
    `);
  } catch {
    /* backfill opcional */
  }
}
