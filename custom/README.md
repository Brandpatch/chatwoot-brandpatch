# custom/

Extensiones propias de BrandPatch a Chatwoot, construidas de forma independiente
a `enterprise/` (que permanece intacta y sin usar). Esta carpeta es donde va
**todo** desarrollo custom que hagamos de ahora en adelante — no solo Custom
Roles, sino también SLA y cualquier feature futura. Este README es un
documento vivo: cada vez que se agregue un desarrollo nuevo bajo `custom/`,
debería sumarse aquí su propia sección siguiendo el mismo formato.

Este README documenta **código**. Para los servidores donde eso corre —las tres
instancias EC2, el despliegue, los avisos y el estado de los respaldos— ver
[INFRASTRUCTURE.md](INFRASTRUCTURE.md).

## Índice

- [Por qué existe esta carpeta](#por-qué-existe-esta-carpeta)
- [Cómo se carga (mecanismo genérico, aplica a todo lo que se agregue acá)](#cómo-se-carga-mecanismo-genérico-aplica-a-todo-lo-que-se-agregue-acá)
- [Reglas de oro (aplican a cualquier desarrollo nuevo acá)](#reglas-de-oro-aprendidas-a-las-malas-aplican-a-cualquier-desarrollo-nuevo-acá)
- [Hallazgos importantes de arquitectura](#hallazgos-importantes-de-arquitectura)
- [Custom Roles](#custom-roles)
  - [Permisos soportados (idénticos a los de la referencia EE)](#permisos-soportados-idénticos-a-los-de-la-referencia-ee)
  - [Feature flag](#feature-flag)
  - [Columna y asociación propias](#columna-y-asociación-propias)
  - [Mapa de archivos (backend)](#mapa-de-archivos-backend)
  - [Mapa de archivos (frontend)](#mapa-de-archivos-frontend)
  - [Bugs encontrados durante el QA (ya corregidos)](#bugs-encontrados-durante-el-qa-ya-corregidos)
  - [Comandos útiles (SSH)](#comandos-útiles-ssh)
- [SLA](#sla)
  - [Feature flag](#feature-flag-1)
  - [Tablas reutilizadas (sin columnas propias)](#tablas-reutilizadas-sin-columnas-propias)
  - [Mapa de archivos (backend)](#mapa-de-archivos-backend-1)
  - [Mapa de archivos (frontend)](#mapa-de-archivos-frontend-1)
  - [Bugs encontrados durante el QA (ya corregidos)](#bugs-encontrados-durante-el-qa-ya-corregidos-1)
  - [Comandos útiles (SSH)](#comandos-útiles-ssh-1)
- [Canal de voz (Twilio)](#canal-de-voz-twilio)
  - [Feature flag](#feature-flag-2)
  - [Tablas y columnas propias](#tablas-y-columnas-propias)
  - [Cómo funciona una llamada entrante](#cómo-funciona-una-llamada-entrante)
  - [Enrutamiento, escalación y cola](#enrutamiento-escalación-y-cola)
  - [Qué llamadas ve cada agente](#qué-llamadas-ve-cada-agente)
  - [Qué cuenta como "atendida"](#qué-cuenta-como-atendida)
  - [Por qué falló una llamada saliente](#por-qué-falló-una-llamada-saliente)
  - [Marcador automático (dialer)](#marcador-automático-dialer)
  - [Aprovisionamiento en Twilio](#aprovisionamiento-en-twilio)
  - [Mapa de archivos (backend)](#mapa-de-archivos-backend-2)
  - [Mapa de archivos (frontend)](#mapa-de-archivos-frontend-2)
  - [Endpoints](#endpoints)
  - [Bugs encontrados durante el QA (ya corregidos)](#bugs-encontrados-durante-el-qa-ya-corregidos-2)
  - [Pendientes conocidos](#pendientes-conocidos)
  - [Comandos útiles (SSH)](#comandos-útiles-ssh-2)
- [Agentes en línea en la barra lateral](#agentes-en-línea-en-la-barra-lateral)
  - [Mapa de archivos (frontend)](#mapa-de-archivos-frontend-3)
- [Timeline de disponibilidad de agentes](#timeline-de-disponibilidad-de-agentes)
  - [Definición de estados](#definición-de-estados)
  - [Feature flag](#feature-flag-3)
  - [Tabla y modelo](#tabla-y-modelo)
  - [Tracker y señales](#tracker-y-señales)
  - [Barrido de desconexión (cron)](#barrido-de-desconexión-cron)
  - [API del timeline](#api-del-timeline)
  - [Mapa de archivos (backend)](#mapa-de-archivos-backend-3)
  - [Mapa de archivos (frontend)](#mapa-de-archivos-frontend-4)
  - [Verificación rápida en dev](#verificación-rápida-en-dev)
- [Asistente en vivo](#asistente-en-vivo)
  - [Feature flags](#feature-flags)
  - [Dirección y tokens](#dirección-y-tokens)
  - [El audio de una llamada](#el-audio-de-una-llamada)
  - [En la pantalla](#en-la-pantalla)
  - [Mapa de archivos (backend)](#mapa-de-archivos-backend-4)
  - [Mapa de archivos (frontend)](#mapa-de-archivos-frontend-5)
  - [Verificación rápida en dev](#verificación-rápida-en-dev-1)

## Por qué existe esta carpeta

Chatwoot Community no incluye ciertas funcionalidades que sí vienen en la
versión Enterprise (pago). En vez de activar el código de `enterprise/` (lo
cual violaría la licencia Enterprise de Chatwoot, aunque el sistema no lo
impida técnicamente — ver "Hallazgos importantes" más abajo), reimplementamos
esas funcionalidades desde cero, con nuestro propio código, bajo esta carpeta.

## Cómo se carga (mecanismo genérico, aplica a todo lo que se agregue acá)

- `config/application.rb` agrega `custom/app/**`, `custom/lib` y
  `custom/listeners` a los `eager_load_paths`, espejando exactamente cómo se
  carga `enterprise/`.
- `custom/config/initializers/*.rb` se cargan igual que los de
  `enterprise/config/initializers`.
- Las clases namespaced bajo `Custom::` se auto-descubren mediante los mismos
  hooks `include_mod_with`/`prepend_mod_with` que usa `Enterprise::` (ver
  `ChatwootApp.extensions` en `lib/chatwoot_app.rb` y
  `config/initializers/01_inject_enterprise_edition_module.rb`).
- `ChatwootApp.custom?` (chequea que la carpeta `custom/` exista) es el
  equivalente a `ChatwootApp.enterprise?`. Las rutas propias van en
  `config/routes.rb` dentro de `if ChatwootApp.custom?`.
- El namespace `Custom` se define explícitamente en
  `custom/config/initializers/00_define_namespace.rb` — **no borrar este
  archivo**, sin él el boot de toda la app se rompe apenas la carpeta
  `custom/` existe (ver "Hallazgos importantes").

## Reglas de oro (aplican a cualquier desarrollo nuevo acá)

1. **Nunca reutilizar una columna o asociación que ya use `enterprise/`.**
   Si el nombre coincide (ej. `custom_role_id`, `custom_role`), el código
   Enterprise correspondiente puede "activarse" solo con nuestros datos, sin
   que lo hayamos llamado nosotros — viola el principio de no depender de
   código con licencia Enterprise. Usar siempre un nombre propio y distinto
   (ej. `brandpatch_custom_role_id`).

2. **Usar `class_name` explícito y absoluto (con `::` al inicio) en
   asociaciones de ActiveRecord** cuando el modelo vive bajo `Custom::`. Rails
   resuelve nombres de clase sin namespace de forma relativa al declarante
   primero — puede encontrar por error otro módulo nuestro (ej.
   `Custom::AccountUser`, que es un módulo de prepend, no un modelo) antes de
   caer al modelo real de nivel superior.

3. **Prefijar los métodos privados de módulos que se prependean sobre una
   clase core** (ej. `Custom::ConversationPolicy`) cuando la misma clase
   también tiene un módulo `Enterprise::` prependeado. Ruby resuelve llamadas
   sin receptor desde el frente de la cadena de ancestros — nombres iguales
   entre `Custom::` y `Enterprise::` hacen que el código de uno dependa
   silenciosamente de los métodos del otro.

4. **El código de `enterprise/` sigue ejecutándose siempre que la carpeta
   exista**, sin importar ningún feature flag. Nuestra única defensa es no
   compartir columnas/asociaciones con él (regla 1) — así queda como código
   inerte que nunca altera nada.

5. **Los feature flags nuevos van con `column: feature_flags_ext_1`**
   (`feature_flags` está al límite de 63/63) y con un `name` propio, distinto
   del equivalente de Enterprise — nunca reutilizar el flag original (ej.
   `custom_roles`, `sla`), porque `Internal::ReconcilePlanConfigService` los
   desactiva automáticamente todos los días vía cron para instalaciones en
   plan community.

6. **`enabled: true` en `config/features.yml` solo aplica a cuentas nuevas**
   (vía `ConfigLoader`, enganchado a `db:migrate`). Para que aplique también a
   cuentas que ya existen, hace falta una migración de datos explícita que
   recorra `Account.find_in_batches` y llame `enable_features!`.

## Hallazgos importantes de arquitectura

- **El "candado" de Enterprise es solo de licencia y UI, no técnico.**
  `ChatwootApp.enterprise?` únicamente chequea si la carpeta `enterprise/`
  existe; no hay ningún check de licencia en runtime. El paywall del
  frontend depende solo de un feature flag. Por eso es fácil "destapar"
  código Enterprise por accidente — de ahí la regla de oro #1.
- **`app/javascript/**` nunca tiene licencia Enterprise**, incluso los
  componentes que renderizan features EE (ej. el paywall de Custom Roles)
  viven bajo la licencia MIT raíz. Solo la carpeta `enterprise/` (backend
  Ruby) tiene su propia licencia distinta.
- **Crear la carpeta `custom/` vacía rompe el boot de toda la app.** El
  mecanismo de inyección de módulos de Chatwoot no está preparado para una
  extensión sin ningún archivo `.rb` real bajo ella (namespace `Custom` sin
  definir). Por eso existe `00_define_namespace.rb`.
- **Anidar `resources :x do resources :y end` en `config/routes.rb` no
  namespacea el controller**, solo la URL. Hace falta `scope module: :x do
  ... end` adentro para que Rails busque el controller en el módulo
  correcto.
- **`ActionController::ParamsWrapper` ya envuelve el body JSON** bajo el
  nombre del recurso automáticamente — el frontend puede mandar los atributos
  "pelados" sin envolver, `params.require(:recurso)` funciona igual.

## Custom Roles

Reimplementación propia de la funcionalidad "Custom Roles" de Chatwoot
Enterprise: permite crear roles con permisos granulares (más allá de
Agente/Administrador) y asignárselos a agentes.

### Permisos soportados (idénticos a los de la referencia EE)

`conversation_manage`, `conversation_unassigned_manage`,
`conversation_participating_manage`, `contact_manage`, `report_manage`,
`knowledge_base_manage`.

### Feature flag

`custom_roles_brandpatch` (`config/features.yml`, `column:
feature_flags_ext_1`, `enabled: true`). Activable/desactivable por cuenta
desde Super Admin → Accounts → editar cuenta → "Custom Roles (Brandpatch)",
o por consola:

```ruby
Account.find(ID).enable_features!('custom_roles_brandpatch')
Account.find(ID).disable_features!('custom_roles_brandpatch')
```

### Columna y asociación propias

`account_users.brandpatch_custom_role_id` / `belongs_to
:brandpatch_custom_role` — deliberadamente separadas de `custom_role_id`
(Enterprise) por la regla de oro #1.

### Mapa de archivos (backend)

| Archivo | Qué hace |
|---|---|
| `db/migrate/20260804180000_add_brandpatch_custom_role_to_account_users.rb` | Columna `brandpatch_custom_role_id` |
| `db/migrate/20260804190000_enable_custom_roles_brandpatch_for_existing_accounts.rb` | Backfill del flag para cuentas existentes |
| `custom/app/models/custom/custom_role.rb` | Modelo `Custom::CustomRole`, validaciones, callbacks de invalidación de caché |
| `custom/app/models/custom/concerns/account.rb` | `Account#brandpatch_custom_roles` |
| `custom/app/models/custom/concerns/account_user.rb` | `AccountUser#brandpatch_custom_role` |
| `custom/app/models/custom/account_user.rb` | Prepend de `permissions` (incluye los permisos del rol) y `filtered_unread_count_visibility_changed?` |
| `custom/app/policies/custom/custom_role_policy.rb` | CRUD del propio Custom Role, admin-only |
| `custom/app/policies/custom/conversation_policy.rb` | Jerarquía de permisos sobre acceso a una conversación puntual |
| `custom/app/policies/custom/contact_policy.rb`, `report_policy.rb`, `csat_survey_response_policy.rb`, `article_policy.rb`, `category_policy.rb`, `portal_policy.rb` | Aplican `contact_manage`, `report_manage`, `knowledge_base_manage` |
| `custom/app/services/custom/conversations/permission_filter_service.rb` | Filtra el listado de conversaciones según el rol |
| `custom/app/controllers/custom/api/v1/accounts/custom_roles_controller.rb` | CRUD vía API, scoping multi-tenant por `Current.account.brandpatch_custom_roles` |
| `custom/app/controllers/custom/api/v1/accounts/agents_controller.rb` | Asignar/quitar el rol al crear/editar un agente |
| `custom/app/views/custom/api/v1/accounts/custom_roles/*.jbuilder`, `custom/app/views/custom/api/v1/models/_custom_role.json.jbuilder` | Respuestas JSON del CRUD |
| `custom/app/views/custom/api/v1/models/_account_user.json.jbuilder` | Expone el rol en la respuesta del usuario logueado |
| `custom/app/views/custom/api/v1/conversations/partials/_conversation.json.jbuilder` | Campo `participating` (ver bugs encontrados) |
| `config/routes.rb` (bloque `if ChatwootApp.custom?`) | Rutas del CRUD |
| `app/views/api/v1/models/_agent.json.jbuilder` (línea agregada) | Expone `brandpatch_custom_role_id` en el listado de agentes |
| `app/views/api/v1/conversations/partials/_conversation.json.jbuilder` (línea agregada) | Llama al partial propio de arriba |
| `app/views/api/v1/models/_user.json.jbuilder` (línea agregada) | Llama al partial de `_account_user` propio |

### Mapa de archivos (frontend)

| Archivo | Qué hace |
|---|---|
| `app/javascript/dashboard/api/ApiClient.js` | Soporte para `options.custom` (prefijo `/custom`) |
| `app/javascript/dashboard/api/customRole.js` | Usa `custom: true` |
| `app/javascript/dashboard/routes/dashboard/settings/customRoles/Index.vue` | Paywall lee `custom_roles_brandpatch` |
| `app/javascript/dashboard/featureFlags.js` | `CUSTOM_ROLES_BRANDPATCH` (no está en `PREMIUM_FEATURES`) |
| `app/javascript/dashboard/routes/dashboard/settings/customRoles/customRole.routes.js` | Usa el flag propio |
| `app/javascript/dashboard/routes/dashboard/settings/agents/{AddAgent,EditAgent,Index}.vue` | Selector y listado usan `brandpatch_custom_role_id` |
| `app/javascript/dashboard/helper/permissionsHelper.js`, `store/modules/auth.js`, `components-next/sidebar/SidebarAccountSwitcher.vue` | Leen `brandpatch_custom_role_id` con fallback al campo viejo |
| `app/javascript/dashboard/store/modules/conversations/helpers.js` | `applyRoleFilter` considera `conversation.participating` |
| `app/javascript/dashboard/components/ChatList.vue` | Guarda contra condición de carrera en `loadMoreConversations` |

### Bugs encontrados durante el QA (ya corregidos)

1. **`applyRoleFilter` (frontend) nunca consideraba "soy participante"** para
   `conversation_participating_manage`, solo "soy assignee" — el backend sí lo
   permitía, pero el navegador escondía la conversación igual. Se agregó el
   campo `participating` al JSON de conversación.
2. **Condición de carrera entre el fetch de cambio de pestaña y el disparador
   de scroll infinito** cuando la lista visible es muy corta — generaba un
   parpadeo cargando/vacío en loop. Se agregó una guarda en
   `loadMoreConversations`.

### Comandos útiles (SSH)

Consulta [el puerto en servicio](../deployment/rollout/README.md#comprobar-el-resultado) y ejecuta
`docker exec -it <contenedor-rails-activo> bundle exec rails runner "..."`.

**Confirmar que todo el mecanismo base está bien cableado:**
```ruby
puts ChatwootApp.custom?
puts ChatwootApp.extensions.inspect
puts Object.const_defined?(:Custom, false)
```

**Confirmar el flag para una cuenta:**
```ruby
account = Account.find(ID)
puts account.feature_enabled?('custom_roles_brandpatch')
```

**Ver qué conversaciones le permite ver el filtro a un agente puntual:**
```ruby
user = User.find_by(email: 'correo@ejemplo.com')
account = Account.find(ID)
account_user = account.account_users.find_by(user_id: user.id)
puts account_user.brandpatch_custom_role&.permissions

filtered = Conversations::PermissionFilterService.new(account.conversations, user, account).perform
filtered.each { |c| puts "id=#{c.id}, assignee_id=#{c.assignee_id.inspect}" }
```

**Ciclo de prueba completo (crea, asigna y limpia un rol de prueba sin dejar residuos):**
```ruby
account = Account.find(ID)
account_user = account.account_users.first
role = account.brandpatch_custom_roles.create!(name: 'QA Temporal', permissions: ['contact_manage'])
account_user.update!(brandpatch_custom_role_id: role.id)
account_user.reload
puts account_user.brandpatch_custom_role&.name
# limpieza
account_user.update!(brandpatch_custom_role_id: nil)
role.destroy!
```

**Confirmar el orden de la cadena de prepends (nuestro módulo debe ir primero):**
```ruby
puts ConversationPolicy.ancestors.first(3).inspect
puts Conversations::PermissionFilterService.ancestors.first(3).inspect
puts Api::V1::Accounts::AgentsController.ancestors.first(3).inspect
```

## SLA

Reimplementación propia de la funcionalidad SLA de Chatwoot Enterprise:
políticas con umbrales de FRT (First Response Time), NRT (Next Response Time)
y RT (Resolution Time), evaluación periódica por job, badge en tiempo real en
la UI, notificaciones a agentes asignados al incumplirse un umbral, reportes
en Informes → SLA, y soporte de business hours. La asignación de una política
puede hacerse manualmente desde el sidebar de conversación o automáticamente
via automatizaciones.

### Feature flag

`custom_sla` (`config/features.yml`, `column: feature_flags_ext_1`,
`enabled: false`). Activable/desactivable por cuenta desde Super Admin →
Accounts → editar cuenta → "SLA (Brandpatch)", o por consola:

```ruby
Account.find(ID).enable_features!('custom_sla')
Account.find(ID).disable_features!('custom_sla')
```

El flag se llama `custom_sla` y no `sla` deliberadamente: `sla` es desactivado
automáticamente cada día por `Internal::ReconcilePlanConfigService` en
instalaciones community. `custom_sla` usa `feature_flags_ext_1`, que ese
servicio no toca.

### Tablas reutilizadas (sin columnas propias)

No se crean tablas ni columnas nuevas. Se reutilizan las tablas de Enterprise:
`sla_policies`, `applied_slas` y `sla_events` — accedidas directamente como
modelos de Rails (`SlaPolicy`, `AppliedSla`, `SlaEvent`), sin pasar por ningún
código de `enterprise/`. Los controladores y rutas de SLA se desbloquean para
cuentas `custom_sla` vía el initializer `01_sla_controller_patches.rb`.

### Mapa de archivos (backend)

| Archivo | Qué hace |
|---|---|
| `config/features.yml` | Flag `custom_sla` en `feature_flags_ext_1` |
| `custom/config/initializers/01_sla_controller_patches.rb` | Desbloquea rutas y controladores enterprise de SLA para cuentas `custom_sla` |
| `custom/app/jobs/custom/trigger_scheduled_items_job.rb` | Hook diario que lanza el job de SLA para cuentas `custom_sla` |
| `custom/app/jobs/custom/sla/trigger_slas_for_accounts_job.rb` | Itera cuentas con `custom_sla` activo y lanza evaluación por cuenta |
| `custom/app/jobs/custom/sla/process_account_applied_slas_job.rb` | Procesa todos los `AppliedSla` abiertos de una cuenta |
| `custom/app/jobs/custom/sla/process_applied_sla_job.rb` | Evalúa un `AppliedSla` individual y crea `SlaEvent` + notificaciones si corresponde |
| `custom/app/services/custom/sla/evaluate_applied_sla_service.rb` | Override del servicio enterprise de evaluación, gateado por `custom_sla` |
| `custom/app/services/custom/sla/business_hours_service.rb` | Override del servicio enterprise de business hours para cálculo de tiempo hábil |
| `custom/app/services/custom/action_service.rb` | `Custom::ActionService#add_sla` — permite la acción "Añadir SLA" en automatizaciones para cuentas `custom_sla` (el servicio enterprise la bloquea tras el flag `sla`) |
| `custom/app/views/custom/api/v1/conversations/partials/_conversation.json.jbuilder` | Expone `applied_sla` y `sla_events` en la API para cuentas `custom_sla` (el partial enterprise los bloquea tras el flag `sla`) |
| `app/views/api/v1/conversations/partials/_conversation.json.jbuilder` (modificado) | Guard de `sla_policy_id` ampliado para incluir `custom_sla`; llama al partial propio |

### Mapa de archivos (frontend)

| Archivo | Qué hace |
|---|---|
| `app/javascript/dashboard/featureFlags.js` | Constante `CUSTOM_SLA` |
| `app/javascript/dashboard/api/inbox/conversation.js` | Método `updateSla` — PATCH con `sla_policy_id` |
| `app/javascript/dashboard/store/modules/conversations/actions.js` | Acción `assignSla` del store |
| `app/javascript/dashboard/routes/dashboard/conversation/ConversationAction.vue` | Selector de política SLA en el sidebar; muestra nombre si ya hay una asignada |
| `app/javascript/dashboard/i18n/locale/en/conversation.json` | Strings i18n para el selector y mensajes de éxito/error |
| `app/javascript/dashboard/routes/dashboard/settings/sla/sla.routes.js` | Ruta de configuración SLA desbloqueada para `custom_sla` |
| `app/javascript/dashboard/routes/dashboard/settings/profile/NotificationPreferences.vue` | Opciones de notificación SLA visibles cuando `custom_sla` o `sla` están activos |

### Bugs encontrados durante el QA (ya corregidos)

1. **`Enterprise::ActionService#add_sla` bloqueaba la acción de automatización**
   para cuentas `custom_sla` — el método tiene un guard `return unless
   @account.feature_enabled?('sla')` que lo hace silencioso. Corregido con
   `Custom::ActionService` que overridea `add_sla` para cuentas `custom_sla`
   y delega a `super` cuando el flag enterprise `sla` está activo.

2. **El partial jbuilder enterprise bloqueaba `applied_sla` y `sla_events`**
   en la respuesta de la API — los exponía solo para cuentas con flag `sla`.
   Corregido con el partial propio en `custom/app/views/...` y ampliando el
   guard de `sla_policy_id` en el partial base para incluir `custom_sla`.

### Comandos útiles (SSH)

Consulta [el puerto en servicio](../deployment/rollout/README.md#comprobar-el-resultado) y ejecuta
`docker exec -it <contenedor-rails-activo> bundle exec rails runner "..."`.

**Confirmar el flag para una cuenta:**
```ruby
puts Account.find(ID).feature_enabled?('custom_sla')
```

**Activar/desactivar manualmente:**
```ruby
Account.find(ID).enable_features!('custom_sla')
Account.find(ID).disable_features!('custom_sla')
```

**Correr el job de evaluación SLA manualmente:**
```ruby
Sla::TriggerSlasForAccountsJob.perform_now
```

**Verificar eventos SLA de una conversación:**
```ruby
conv = Conversation.find_by(display_id: NUMERO)
puts conv.sla_policy&.name
puts conv.applied_sla.inspect
conv.sla_events.each { |e| puts "#{e.event_type} | #{e.created_at}" }
```

**Verificar notificaciones SLA enviadas:**
```ruby
Notification.where(notification_type: %w[sla_missed_next_response sla_missed_resolution])
            .order(created_at: :desc).limit(10).each do |n|
  puts "#{n.notification_type} | user_id: #{n.user_id} | read: #{n.read_at.present?}"
end
```

**Confirmar que `ReconcilePlanConfigService` no desactiva el flag:**
```ruby
Internal::ReconcilePlanConfigService.new.perform
puts Account.find(ID).feature_enabled?('custom_sla') ? 'ACTIVO ✓' : 'DESACTIVADO ✗'
```

## Canal de voz (Twilio)

Reimplementación propia de llamadas de voz sobre Twilio, independiente del
`channel_voice` de Enterprise: llamadas entrantes y salientes atendidas desde
el navegador con el SDK de Twilio Voice, enrutamiento entre agentes con
escalación y cola, grabación de llamadas, un widget flotante en el dashboard,
y una sección de Llamadas en Informes.

Es, con diferencia, el desarrollo más grande bajo `custom/`: 28 de los 59
archivos Ruby, más un frontend propio y nueve migraciones.

**No se creó un canal nuevo.** La voz se monta encima de `Channel::TwilioSms`
mediante la columna `voice_enabled`, así que un mismo inbox puede tener SMS y
voz. La consecuencia práctica —desde un inbox de voz se pueden enviar SMS al
cliente, y cuestan— se relevó y se decidió dejarla así.

### Feature flag

`channel_voice_brandpatch` (`config/features.yml`, `column:
feature_flags_ext_1`, `enabled: false`). Activable por cuenta desde Super
Admin → Accounts → editar cuenta → "Voice Channel (Brandpatch)", o por
consola:

```ruby
Account.find(ID).enable_features!('channel_voice_brandpatch')
Account.find(ID).disable_features!('channel_voice_brandpatch')
```

Se llama así y no `channel_voice` por la regla de oro #1: ese nombre es el
flag de Enterprise y reutilizarlo activaría su código con nuestros datos.

**La voz es opt-in en dos niveles.** El flag habilita la cuenta para *crear*
inboxes de voz; cada inbox decide por separado con `voice_enabled`. Activar el
flag en una cuenta que ya tiene inboxes de Twilio **no les enciende la voz**.

### Tablas y columnas propias

| Tabla / columna | Qué guarda |
|---|---|
| `calls` | Una fila por llamada: `provider_call_id` (el SID de Twilio, único por proveedor), `direction`, `status`, `started_at`, `duration_seconds`, `end_reason`, `accepted_by_agent_id`, `current_ring_agent_id`, `meta` (jsonb), `transcript` |
| `call_ring_attempts` | Un **turno de timbre** por agente y llamada: `agent_id`, `rang_at`, `ended_at`, `outcome`. Es lo que permite atribuir una llamada perdida a un agente concreto |
| `channel_twilio_sms.voice_enabled` | Enciende la voz en ese inbox |
| `channel_twilio_sms.twiml_app_sid` | La TwiML App que el código crea en Twilio |
| `channel_twilio_sms.api_key_secret` | Credencial para acuñar los tokens del SDK |

Estados de una llamada (`Custom::Call::STATUSES`): `ringing`, `in_progress`,
`completed`, `no_answer`, `failed`, `rejected`. Los cuatro últimos son
terminales.

Resultados de un turno (`Custom::CallRingAttempt::OUTCOMES`): `answered`,
`timeout`, `rejected`, `caller_hangup`, `superseded`. Para las métricas, sólo
`timeout` y `rejected` cuentan como perdida atribuible al agente
(`MISSED_OUTCOMES`); `caller_hangup` y `superseded` no son culpa suya.

**`db/schema.rb` está desactualizado** y no refleja `call_ring_attempts` ni
`current_ring_agent_id`. No es un problema para instalar —`db:chatwoot_prepare`
carga el esquema y después migra— pero no sirve como referencia; mirar la base.

### Cómo funciona una llamada entrante

1. Twilio recibe la llamada y hace POST al `voice_url` del número, que apunta
   a `/twilio/voice/custom/call/<numero>`.
2. `Custom::Twilio::VoiceController#call_twiml` valida la firma de Twilio,
   resuelve o crea la llamada con `InboundCallBuilder` y devuelve el TwiML que
   mete al cliente en una conferencia. En una bandeja con el menú de idioma
   encendido devuelve antes el menú, y el paso 3 espera a que el cliente elija
   (ver "Menú de idioma de las entrantes").
3. `CallRouter` elige el primer agente y se abre su turno en
   `call_ring_attempts`. Se arma `CallRingTimeoutJob` con el timeout del inbox.
4. El agente ve el widget flotante y contesta. El navegador se conecta por el
   SDK y `ConferenceController#create` reclama la llamada en exclusiva.
5. Al terminar, Twilio postea a `/status/` y a `/conference_status/`, y la
   grabación llega por `/recording_status/`, que la adjunta vía ActiveStorage.

**A quién le queda la conversación.** La decide `Custom::Call#assign_conversation_to!`,
en un solo lugar: si la llamada creó la conversación, se la lleva quien
contesta; si ya existía, se respeta a su dueño **si es un agente humano** que
venía trabajándola. Un AgentBot (o una conversación sin dueño) no cuenta como
dueño que respetar: sigue el mismo ciclo de la llamada (timbre, escalamiento y
claim) y queda con quien la atiende. Las dos distinciones se apoyan en
`conversation_created` y `conversation_had_human_owner`, flags que
`InboundCallBuilder` estampa en `calls.meta` al crear la llamada (antes de
cualquier asignación del timbre). `conversation_created` hacía falta porque el
auto-assignment del inbox pone dueño al crearse la conversación, eligiéndolo
con su propio round robin, que no sabe nada de llamadas y hasta elige a alguien
que ya está en una.

**A quién le suena primero.** `CallRouter` acepta un `preferred_agent_id` para
timbrarle primero al agente que ya venía atendiendo el hilo. No relaja la
elegibilidad: sigue teniendo que estar online, libre y ser miembro del inbox,
así que sólo se adelanta en la cola. No se aplica si la llamada creó la
conversación, si no está abierta, o si lleva parada más de
`ASSIGNEE_PREFERENCE_WINDOW` (30 min).

**Cuatro escritores compiten por el estado final** de una llamada:

| Escritor | Cuándo |
|---|---|
| `Custom::Voice::StatusUpdateService` | webhook `/status/` de Twilio |
| `Custom::Voice::Conference::Manager` | eventos de conferencia (entra, sale, termina) |
| `ConferenceController#destroy` | el agente cuelga o declina desde el widget |
| `CallRingTimeoutJob#expire_call!` | se agotó `max_wait_seconds` con la llamada en cola |

El punto de entrada único es
`Custom::Voice::CallStatus::Manager#process_status_update`, y **gana el primero
que llega**: el resto rebota contra `return if
TERMINAL_STATUSES.include?(call.status)`. Tenerlo presente antes de tocar
cualquier cosa que escriba el estado — un bug real salió de ahí, con dos
escritores separados por menos de 200 ms.

### Menú de idioma de las entrantes

Antes de sonarle a un agente, la llamada puede preguntarle al cliente su idioma
("Para español, marque 1. For English, press 2.") y enrutarse a agentes que lo
hablen. Es un interruptor por bandeja, `voice_language_menu_enabled` en
`provider_config` (Ajustes → Voz, "Preguntar idioma a quien llama"), apagado
por defecto: sin él la entrante va directo al paso 3 de arriba.

**Cómo corre.**

1. `call_twiml` crea la llamada con `defer_routing: true`. `InboundCallBuilder`
   no elige agente todavía y deja `meta['routing_deferred']` en `true`.
2. `show_language_menu?` (entrante, no es la pata de un agente y
   `routing_deferred?`) devuelve el menú: un `<Gather>` de una tecla con
   `LANGUAGE_GATHER_TIMEOUT` de 3 s y `action_on_empty_result`, así que Twilio
   llama a `/twilio/voice/custom/language/:phone` exactamente una vez por
   intento, haya habido tecla, silencio o una tecla inválida.
3. `VoiceController#language`: 1 es español y 2 inglés. Cualquier otra cosa
   repite el menú una vez (con "Opción no válida" si hubo una tecla). Hay
   `LANGUAGE_MAX_ATTEMPTS` = 2 intentos en total, compartidos entre silencio y
   tecla inválida, y el segundo fallo cae a español.
4. `finish_language_menu!` guarda el idioma en `meta['language']` y llama a
   `InboundCallBuilder.continue_routing!`: ahí se elige el agente, se apaga
   `routing_deferred` y se arma el timeout de timbre. `CallRouter` prefiere a los
   agentes con ese idioma en su perfil (`brandpatch_voice_languages`) y, si no
   hay ninguno disponible, cae a cualquiera.

**`routing_deferred` es una marca propia y no "no hay idioma todavía".** Una
llamada de una bandeja sin menú tampoco tiene nunca idioma, y quedaría excluida
para siempre. La marca se enciende al crear la llamada y se apaga exactamente
cuando se enruta. Mientras está encendida, `Conference::Manager#assign_waiting_calls!`
deja la llamada en paz: ofrecérsela a un agente sería sonarle antes de que el
cliente termine de elegir idioma.

**Si el cliente cuelga durante el menú.** Twilio igual llama a `#language`, con
`CallStatus=completed`. En ese caso no se guarda idioma, no se enruta y no le
suena a nadie: la llamada la cierra el callback de estado de Twilio o, si no
llegó, `LanguageMenuTimeoutJob` a los 30 s, que existe para eso. La llamada queda
con `routing_deferred` en `true`, sin idioma y sin turnos de timbre, y el CSV la
muestra con el motivo "Caller hung up in the language menu". (Antes de este
arreglo, COM-1637, se enrutaba igual: a un agente le sonaba unos 0-2 s una llamada
muerta y la llamada quedaba con idioma español sin que el cliente lo hubiera
elegido. Esas llamadas viejas siguen así en la base.)

### Enrutamiento, escalación y cola

Si el agente no contesta dentro de `ring_timeout_seconds` (30 s por defecto),
`CallRingTimeoutJob` cierra su turno como `timeout` y
`CallEscalationService` ofrece la llamada al siguiente agente elegible,
excluyendo a los que ya sonaron (`meta['rang_agent_ids']`). Si no queda
ninguno, la llamada se desasigna y queda en cola hasta `max_wait_seconds`
(300 s por defecto), donde cualquier agente puede tomarla.

En una transferencia de la IA, si el timbre automático está en pausa o no
hay nadie disponible, el cliente puede marcar uno para esperar hasta 45
segundos o el máximo de la bandeja si es menor. El plazo empieza al entrar
en cola, después de la elección. Si el último agente deja de estar disponible
al reservar o tras un timbre sin respuesta, rige el mismo límite desde la
entrada en cola. La pausa sigue vigente y el equipo conserva
la posibilidad de atender manualmente. Las llamadas que ya se conectaron
quedan fuera de este límite.

El trabajo de revisión comprueba la conexión 35 segundos después del cierre.
En `meta.ai`, `handoff_outcome` distingue `connected` de `unconfirmed` y
`handoff_wait_seconds` mide el tiempo desde la entrada en cola hasta la
conexión o el fin de la espera. Una pulsación en el panel por sí sola no
confirma que el agente llegó a la conferencia. Si falta la confirmación,
el equipo recibe una nota privada única para revisar el caso y los contactos
posteriores. La nota no autoriza una devolución de llamada.

Declinar desde el widget hace lo mismo que un timeout —pasa al siguiente— pero
cierra el turno propio como `rejected`, que sí cuenta contra ese agente.

**`status = 'rejected'` no lo escribe nunca nadie.** Está en `STATUSES` y en
`TERMINAL_STATUSES`, pero el rechazo vive por turno, en
`call_ring_attempts.outcome`, que es el único lugar donde una llamada que sonó
en varios agentes puede guardar una respuesta distinta para cada uno.
Cualquier consulta que dependa de ese status devuelve vacío.

### Qué llamadas ve cada agente

Administradores y roles con `report_manage` ven todas las de la cuenta;
`CallFinder#filter_by_visibility` sale antes de aplicar nada.

Para el resto, una llamada es suya si **la atendió**, o si **le dieron un turno,
lo perdió y nadie más la atendió**. La regla vive en `CallFinder#belonging_to`:

```ruby
accepted_by_agent_id = X OR (id IN turnos_perdidos_de_X AND NOT ANSWERED_SQL)
```

Las tres partes importan:

- **Sin la segunda mitad, un agente no puede ver ni una de sus perdidas.** Una
  llamada que nadie atendió tiene `accepted_by_agent_id` vacío, así que pedir
  sólo esa columna dejaba la solapa "Perdidas" incapaz de devolver una fila.
- **Sin el `NOT ANSWERED_SQL`, se le entrega una llamada ajena.** Declinar no
  termina una llamada: el router se la pasa al siguiente agente, que a menudo la
  contesta. Esa llamada ya no es suya para leer, con su contacto, su
  conversación y su grabación.
- **`filter_by_visibility` y `filter_by_agent` tienen que usar las dos la misma
  definición.** Cuando estaban separadas, la página —que manda siempre el id del
  propio agente— volvía a filtrar por `accepted_by_agent_id` una línea después
  y anulaba la visibilidad recién corregida.

**La cifra de perdidas puede ser mayor que el total del listado, y es correcto.**
`missed_calls` cuenta turnos, igual que los Informes, e incluye las llamadas que
otro agente terminó rescatando; el listado no las muestra. Son dos preguntas
distintas —cuántas veces no la tomé, y cuáles puedo abrir— y que otro la
rescatara no borra lo primero ni da derecho a lo segundo. Decisión de producto,
no un bug pendiente.

### Qué cuenta como "atendida"

Ni `accepted_by_agent_id` ni `status` lo dicen solos. Quien cuelga mientras
timbra cae en `completed` sin nadie en la llamada, y `finalize_call!` estampa
`accepted_by_agent_id` también cuando el agente declina, así que esa columna
por sí sola acredita un rechazo como si fuera una respuesta. La definición
buena es `Custom::Call::ANSWERED_SQL`, y de ahí salen los scopes `answered` y
`unanswered`.

Esa misma regla existe **dos veces**, porque tres superficies tienen que estar
de acuerdo:

| Dónde | Quién la usa |
|---|---|
| `Custom::Call::ANSWERED_SQL` (Ruby) | Informes, `CallFinder`, métricas propias |
| `Custom::Call#answered?` (Ruby) | El gemelo por fila del anterior, para un registro ya cargado |
| `isMissedInboundVoiceCall` en `components-next/message/constants.js` | La burbuja de la conversación |

**Nada verifica que sigan alineadas.** Si se toca el scope en Ruby sin tocar el
helper de JS, el frontend se desalinea en silencio — que es exactamente el bug
que hacía que la misma llamada saliera "perdida" en los Informes y "Llamada
finalizada" en la conversación. Al modificar una, revisar la otra.

**El listado de llamadas ya no es una de esas superficies.** La etiqueta de
cada fila (En curso / Entrante / Saliente / Perdida / Sin respuesta / Fallida)
la decide `Custom::Call#display_kind`, se sirve como `kind` en el payload y el
front la muestra tal cual: `getCallKind()` ya no existe. Se hizo al construir
`calls/csv`, porque el archivo necesitaba la misma respuesta que la pantalla y
una segunda implementación en Ruby habría sido la tercera copia de la regla.

Ni el estado ni la dirección contestan solos esa pregunta: **la llamada perdida
más común en producción es una entrante que Twilio reporta como `completed`**,
porque la llamada ocurrió y el cliente cortó mientras sonaba — 549 en 30 días,
sobre 1.210 perdidas en total. Un CSV que mostrara el estado crudo diría
justo lo contrario de lo que pasó.

La traducción se verificó contra producción antes de reemplazar nada:
**55.938 llamadas de 30 días, cero discrepancias** entre `display_kind` y el
`getCallKind()` que sustituye.

### Por qué falló una llamada saliente

Twilio manda `ErrorCode` en el webhook de status cuando una llamada no llega a
conectar. `StatusUpdateService` lo clasifica contra
`Custom::Call::FAILURE_REASON_BY_CODE` y guarda dos cosas en `calls.meta`: el
motivo ya traducido (`failure_reason`) y el código crudo
(`provider_error_code`), para poder diagnosticar un final que nadie anticipó
sin volver a los logs. Un código que no esté en la tabla cae en `unreachable`.

Se guarda **sólo para salientes**: una entrante que falla lo hizo antes de
llegar a nosotros y el agente no tiene nada que corregir ahí.

**El orden dentro de `CallStatus::Manager` importa.** `failure_reason` vive en
`meta`, así que se escribe sobre el registro *antes* de que `attrs[:meta]` lea
ese hash; asignarlo después se perdería en silencio. Y como todo lo demás en ese
camino, sólo lo escribe el primer escritor que llega a un estado terminal — que
es justamente el que sabe por qué terminó.

**`LINE_BUSY` existe pero ningún código lo mapea**: Twilio reporta una línea
ocupada como estado de la llamada, no como error, así que nunca llega con
código. El nombre está para el día que eso cambie.

La burbuja muestra el motivo en su subtexto. Cuando no hay motivo, el texto por
defecto de una saliente fallida dice que la llamada no fue atendida, no que el
contacto no atendió: eso último era falso para un número inexistente y hacía que
el agente insistiera contra un número mal cargado.

### Pausa de llamadas y traspasos desde la IA

En **Ajustes de la cuenta → Pausar llamadas entrantes**, el administrador
elige 15, 30 o 60 minutos, o bien reanudación manual. La pausa afecta a todo
el equipo de la cuenta. Para una reunión, elegir la duración prevista. El
panel indica cuándo se reanudará el timbrado. Las pausas antiguas y las
peticiones sin duración conservan la reanudación manual.

- Una pausa evita el timbrado automático. El equipo sigue viendo los chats.
  La llamada que ya está en curso no se corta.
- Si la IA intenta un traspaso durante la pausa, se crea una nota privada
  en la conversación. El cliente escucha que las llamadas están en pausa,
  que puede escribir por el chat y que puede marcar **1** para esperar.
  Si no marca 1, se registra una llamada no atendida. Esta salida no activa
  una devolución automática.
- Si decide esperar, el equipo puede atender manualmente. Al terminar la
  pausa, la siguiente revisión de la cola puede hacer sonar el teléfono
  de un agente disponible. Se mantiene el intervalo configurado por línea.
- El límite de espera tras la IA empieza al entrar en la cola. Una llamada
  con un traspaso solicitado no prueba que alguien haya contestado. Consultar
  los turnos de timbrado y la unión a la conferencia para verificarlo.

Para probar en una línea interna, pausar el timbrado, pedir hablar con una
persona y comprobar la nota. Probar tanto el silencio como la tecla 1.
Reanudar con el cliente en espera y confirmar que solo suena un agente y que
ambas partes se oyen. Repetir con el equipo disponible desde el principio.
La configuración de devolución de llamadas es independiente de esta prueba.

### Pausa de un agente hasta aprobar su examen

`/custom/api/v1/accounts/:account_id/training_pauses` (solo administradores):
`GET` lista los agentes en pausa, `PUT /:user_id` pausa y `DELETE /:user_id`
reanuda. La usa el recolector de prácticas de chat-scraper, que decide según
los exámenes; no hay pantalla en Chatwoot. Se guarda en `accounts.settings`
(`brandpatch_training_paused_agents`), sin migración.

- Un agente en pausa no recibe llamadas entrantes, ni del marcador, ni chats
  nuevos. Tampoco puede tomar una llamada en espera desde la conversación.
- Si un cliente suyo vuelve a escribir en una conversación resuelta, pasa a
  otro agente disponible. Si no hay ninguno, se queda con él.
- Sí puede llamar, practicar en la bandeja Training y terminar los chats que
  ya tiene abiertos.

### Bandeja Training: solo clientes de práctica

Una bandeja Training (`Channel::TwilioSms#training?`) existe para llamar a
clientes de práctica, que son computadoras. Solo se puede llamar desde ella a
un contacto que tenga la etiqueta `practice-customer`
(`Custom::Voice::PracticeCallsOnly::PRACTICE_LABEL`). A cualquier otro se le
niega antes de crear o marcar nada, con un 409 y un aviso en el idioma de la
página.

**Orden para publicar.** Si se publica antes de etiquetar, nadie puede
practicar.

1. Crear la etiqueta `practice-customer` en Ajustes → Etiquetas.
2. Ponerla en cada contacto de práctica (en el contacto, no en la conversación).
3. Filtrar los contactos por esa etiqueta y comprobar que están todos.
4. Publicar. Después, probar desde la bandeja Training: un contacto de práctica
   debe sonar, y uno con tu propio número y sin la etiqueta debe dar el aviso.

Un contacto de práctica nuevo necesita la etiqueta antes de su primera llamada.
No renombrar ni borrar la etiqueta: el nombre está fijo en el código.

- La regla está en un solo módulo, que va delante de los dos constructores de
  llamadas salientes: el nuestro, que usan el botón del contacto, el de la
  conversación, «Llamar de vuelta», la API y el marcador, y el de Enterprise, cuyo
  endpoint (`/api/v1/.../contacts/:id/call`) sigue abierto a quien tenga una
  clave de API. El marcador y las devoluciones de la IA ya dejaban fuera estas
  bandejas. Las llamadas de WhatsApp Cloud van por otro tipo de canal, que no
  puede ser Training.
- Una práctica en curso no se toca: la etiqueta solo se mira al empezar a llamar.
- En las demás bandejas no cambia nada, y la etiqueta ni se consulta.
- Evita errores, no abusos: un agente que puede editar contactos puede poner la
  etiqueta o cambiar el número de un contacto que ya la tiene.

### Devolución de llamada por interrupción

La opción `ai_drop_return_brandpatch` viene apagada. Requiere también
`auto_dialer_brandpatch` y una línea telefónica de voz con llamadas entrantes
habilitadas. Quedan fuera las prácticas y WhatsApp. Web y Sidekiq requieren
el mismo valor de `AI_DROP_RETURN_SCOPE`. Si falta, está mal formado o venció,
no se permite ninguna devolución. Para una prueba individual, seguir los
pasos de la sección siguiente. El valor `all` permite las devoluciones
habituales con agentes en todas las líneas aptas de las cuentas habilitadas.

Si el cliente pide expresamente que lo llamen si se corta, Alejandro puede
incluir `devolucion` en el informe firmado de esa llamada. La solicitud solo
vale para un intento al mismo número. Una desconexión por sí sola no demuestra
una falla técnica. Tampoco autoriza una llamada.

- El informe y el cierre pueden llegar en cualquier orden. Se revisa el caso
  35 segundos después de tener ambos datos. La ventana vence a los cinco minutos.
- Si se cortó antes de llegar a una persona, se comprueban el fin de la llamada
  en Twilio, la identidad de la línea entrante, el contacto, sus preferencias,
  la conversación y cualquier contacto posterior. Si hay otro registro con el
  mismo número en la cuenta se omite la devolución.
- Si Twilio todavía está cerrando la llamada o la consulta falla temporalmente,
  se vuelve a consultar el estado cada 15 segundos, hasta cuatro consultas en
  total dentro de los cinco minutos. Los trabajos duplicados comparten ese
  límite. Una consulta interrumpida deja su turno disponible para otro
  trabajador pasados 30 segundos si la cola vuelve a entregar el trabajo.
  Solo se reserva el intento de llamada después de verificar el cierre.
  Si ya se pidió marcar y se pierde la respuesta, no se vuelve a marcar.
- En el modo con agente, el marcador reserva primero a una persona disponible. El agente recibe la
  conversación original y puede leer el resumen antes de hablar. Al unirse,
  se comprueban de nuevo las condiciones antes de marcar. La solicitud queda
  consumida aunque no haya agentes o se pierda la respuesta del proveedor.
- Un traspaso que figura como completado sin constancia de atención requiere
  revisión humana. Si tampoco hay registro de timbrado, se puede dejar una
  nota privada. Ese resultado ambiguo nunca inicia una llamada.

La prueba local `ruby script/test_ai_drop_return.rb` usa datos inventados.
Antes de activar la opción, comprobar en un entorno de pruebas los eventos
reales de Rails, la cola de trabajos, el estado del proveedor y la unión del
agente con un número interno. Desactivar la opción bloquea los intentos antes
de marcar, sin interrumpir las llamadas que ya están conectadas.

### Devolución automática con la asistente de voz

En una línea habilitada, la asistente puede devolver una llamada sin reservar a un agente. El cliente debe haber pedido la devolución durante la llamada o haber autorizado expresamente la recuperación de llamadas futuras. En ambos casos debe recibir el aviso de voz correspondiente. Un traspaso a una persona conserva el flujo del equipo. La asistente solo puede retomar una explicación pública. No reutiliza la verificación de la cuenta ni las aprobaciones de la llamada original.

1. Desplegar primero [el servidor de voz compatible](https://github.com/COMPINCHE-LLC/superagent-IA/pull/340). Comprobar que la línea usa Alejandro y que el informe firmado llega a Chatwoot. Después actualizar web y workers de Chatwoot. Mantener las opciones desactivadas durante el despliegue.
2. Elegir una línea telefónica con un contacto real de prueba fuera del perfil de entrenamiento y de la cuenta compartida de pruebas. En web y Sidekiq, configurar `AI_VOICE_CALLBACK_INBOX_IDS` con el ID de ese buzón y `AI_DROP_RETURN_SCOPE` con el valor firmado que se describe abajo. Verificar ambos procesos antes de activar `ai_drop_return_brandpatch` y `ai_voice_callback_brandpatch`. Se requiere `auto_dialer_brandpatch` y habilitarlo afecta también al marcador de ventas. Una lista vacía impide la devolución con IA.
3. Confirmar que la línea tiene voz entrante, que el contacto participa en el porcentaje de atención con IA, que no hay una pausa y que `VOICE_AI_STREAM_URL` usa WSS. El informe firmado debe incluir `devolucion`, `devolucionIA: true`, `colgo_cliente` y `caller_hung_up`, sin motivo de traspaso. Se guarda el modo elegido al entrar en la llamada. Se vuelven a comprobar las condiciones antes de marcar y al contestar.
4. Preguntar por los precios y decir “Si se corta, llámame”. Esperar el aviso y colgar. Al contestar, decir “Sí, por favor” y preguntar por el plan de una semana. Comprobar un solo intento, una sola conversación, dos SID y una nota privada. Pedir después una persona y verificar el timbre, la conversación y el audio en ambos sentidos.
5. Repetir con buzón de voz, línea ocupada, negativa, nueva llamada entrante y pausa. La asistente solo habla si Twilio clasifica la respuesta como humana. Si falla la creación o se pierde su respuesta, nunca se intenta marcar otra vez. Una devolución no puede generar otra.

La llamada original guarda `return_call_id` cuando se conoce la segunda llamada. La devolución guarda `ai_callback_source_id`. Si la asistente transfiere a una persona, la llamada pasa a la cola entrante y conserva ambos vínculos y el mensaje saliente. En el servidor de voz, los eventos `call started` y `call summary` incluyen `aiCallback: true`.

#### Permiso registrado para llamadas futuras

Cuando el cliente haya autorizado explícitamente una llamada automática si
se interrumpe una explicación pública en llamadas futuras, un administrador
puede revisar el audio y registrar ese permiso. La tecla 9 y la frase
«si se corta, llámame» solo sirven para la llamada actual.

El administrador envía JSON por
`PUT /custom/api/v1/accounts/{account_id}/calls/{call_id}/ai_callback_consent`.
El ID corresponde a la llamada entrante grabada donde se escucha el permiso.
Se requieren los siguientes tres campos.

| Campo | Valor |
| --- | --- |
| `scope` | `one_ai_return_per_interrupted_public_answer` |
| `recording_second` | Segundo entero dentro de la grabación de la asistente donde se oye la autorización |
| `expires_at` | Fecha límite acordada en segundos Unix, con un máximo de 30 días desde el fin de la llamada grabada |

La respuesta satisfactoria es HTTP 204. Solo aplica a llamadas posteriores
del mismo contacto, cuenta, buzón y números de origen y destino. Se guarda
el administrador, el instante del permiso y la referencia al audio.
Registrar el permiso no marca el número ni modifica la configuración de la
línea. Tanto la grabación como la nueva llamada deben estar dentro del
ámbito activo de la prueba o del despliegue. Registrar permisos solo después
de actualizar todos los procesos web y Sidekiq.

En una nueva llamada, `callback_opt_in` identifica el permiso mediante una
firma ligada a los números y al SID. El servidor debe haber reproducido
el aviso y detectado una interrupción técnica de una respuesta apta.
En ese caso devuelve `devolucionPrevia` en el informe firmado, separado de
`devolucion`, `devolucionIA` y `revisionInterrupcion`. Colgar normalmente no
activa esta vía. La caída de audio tampoco garantiza que haya terminado la
llamada. Se comprueba el cierre con Twilio y se excluyen los casos ya
atendidos. Si la conexión falló y el sistema pasó automáticamente a la cola,
se exige además la comprobación independiente de que nadie contestó y de
que la persona no pidió el traspaso.

El cliente puede revocar el permiso por voz. El informe firmado incluye
`revocarDevolucion` y el rechazo queda registrado al recibir el informe,
incluso si todavía no se ha procesado la transcripción. Una corrección
firmada puede cancelar solicitudes pendientes del mismo contacto en otros
buzones de la cuenta y corregir las instrucciones de devolución ya publicadas.
En el canal normal, `motivo: no_llamar` bloquea también las devoluciones
futuras. Si hay otro motivo de traspaso o se corta la llamada, el informe
puede conservar ese motivo y enviar a la vez `revocarDevolucion: true` y
`noLlamarPermanente: true` para registrar el mismo bloqueo. Si quien contesta
indica que es un número equivocado, el informe de la devolución también
revoca el permiso. El administrador puede usar `DELETE` en la misma ruta de
la grabación original. Para renovar el permiso se requiere una nueva
grabación posterior a la revocación. Se comprueban
el permiso y el audio antes de marcar y al contestar, junto con los
controles de pausa, cambio de número y contacto posterior. Si se revocó,
caducó o se retiró la grabación, se detiene la recuperación.

#### Prueba de una hora con un único contacto

Con el código desplegado y las devoluciones apagadas, verificar una llamada entrante anterior de ese contacto, su número E.164 autorizado, la cuenta y el buzón. En Rails, generar el valor de `AI_DROP_RETURN_SCOPE` con las variables locales ya verificadas. Evitar registrar el número o el valor generado en logs, tickets o el historial de comandos.

```ruby
previous = Custom::Call.twilio.find_by!(account_id: account_id, inbox_id: inbox_id, id: call_id, direction: :incoming)
scope = Custom::Voice::AiDropReturn.trial_scope(previous, expected_number: verified_number)
raise 'Revisar el contacto y la línea' unless scope
```

Usar el mismo valor en Rails y Sidekiq. Comprobar que ambos procesos tienen el mismo inicio de prueba mediante `Custom::Voice::AiDropReturn.trial_start`. La ventana dura 3600 segundos desde la emisión y exige una nueva llamada. La firma vincula la cuenta, el buzón, el contacto y ambos números. Se comprueba al entrar, al procesar el informe, al marcar y al contestar. Cada solicitud conserva su ventana original. Si la prueba caduca o cambia, se descarta la solicitud. No se reserva un agente ni se devuelve una llamada con una persona durante la prueba. Las llamadas entrantes y los traspasos en curso siguen su ruta habitual.

Al terminar, desactivar `ai_drop_return_brandpatch` y retirar el valor de prueba de ambos procesos. Usar `AI_DROP_RETURN_SCOPE=all` solo para un despliegue general autorizado o en una cuenta aislada. En ese modo, `AI_VOICE_CALLBACK_INBOX_IDS` limita la IA y las demás líneas aptas conservan el flujo con agentes.

Para frenar el modo automático, desactivar `ai_voice_callback_brandpatch`. En el modo general, las nuevas solicitudes pueden seguir llegando al equipo. Para detener ambos tipos de devolución antes de marcar, desactivar `ai_drop_return_brandpatch`. Una llamada ya enviada al proveedor puede sonar. Las llamadas conectadas siguen su curso.

### Marcador automático (dialer)

Llamadas salientes a leads que dispara nuestro sistema de leads, sin que el
agente haga clic. La regla de producto es que **ningún cliente atienda y no
encuentre a nadie**: el sistema marca sólo cuando hay un agente libre, y al
cliente se lo llama recién cuando ese agente ya está dentro de la conferencia.

**Flag**: `auto_dialer_brandpatch` (`feature_flags_ext_1`, `enabled: false`),
aparte de `channel_voice_brandpatch`. Con el flag apagado los endpoints
devuelven 404 y nada más cambia: todo el resto del flujo se activa sólo para
llamadas que llevan `meta['dialer']`, y también las crea el flujo de devolución cuando ambas opciones están habilitadas.

**Flujo:**

1. `POST .../inboxes/:inbox_id/dialer_calls` (administrador, con el
   `api_access_token` de un usuario). `CallRouter#reserve_for_dialer!` toma el
   mismo advisory lock por cuenta que `reserve_for!` y elige agente con las
   mismas reglas: miembro del inbox, online en `OnlineStatusTracker`, libre en
   toda la cuenta, round robin. Rechaza con 409 si la cuenta está en pausa
   (`paused`), si hay una entrante en cola sin agente (`inbound_waiting`: la
   entrante tiene prioridad) o si no hay nadie (`no_agent_available`).
2. Dentro de esa misma transacción `DialerCallBuilder` crea contacto,
   conversación (reusa una abierta del contacto en ese inbox) y la llamada,
   reutilizando `OutboundCallBuilder` sin marcar. La llamada nace `outgoing`,
   `ringing`, con `accepted_by_agent` = el agente elegido, así que ese agente
   queda ocupado desde el commit para las entrantes y para el siguiente pedido
   del dialer. La nota del lead va como nota privada, escrita por el usuario
   de la API.
3. Se avisa al agente por **su propio stream** (`voice_call.dialer_call_assigned`,
   con la nota; no por el de la cuenta, que lo reciben todos). El widget se une
   solo, aunque la pestaña esté en segundo plano, por el mismo camino que una
   saliente manual (`ConferenceController#create` + `device.connect`), y abre la
   conversación. Si el navegador no puede unirse (sin micrófono, Device que no
   registra) cuelga por el `DELETE` de siempre y el servidor libera al agente.
   Con varias pestañas abiertas sólo se une la que toma el Web Lock.
4. Cuando `Conference::Manager` procesa el *participant-join* del agente,
   `DialerCustomerLeg#dial!` llama al cliente, una sola vez: la fase pasa de
   `awaiting_agent` a `dialing` bajo el lock de la fila.
5. Si el agente no se une en 15 s, `DialerAgentJoinTimeoutJob` termina la
   llamada como `failed` con `end_reason = agent_did_not_join`. Al cliente nunca
   se lo llamó.

**El `provider_call_id` es un placeholder** (`dialer-<uuid>`) durante toda la
vida de la llamada, porque la fila existe antes de que Twilio tenga un SID que
darle y el frontend identifica la llamada por ese valor de punta a punta. El
SID real del cliente queda en `meta['dialer']['customer_call_sid']`, y todas
las URLs de esa pata (TwiML, status, AMD) llevan el placeholder como
`dialer_sid` en el query string — Twilio firma la URL completa, así que no se
puede falsificar. `Custom::Call#provider_leg_sid` es lo que hay que usar para
hablarle a Twilio de esa pata (colgar, reconciliar).

**AMD**: asíncrono (`machine_detection: Enable`, `async_amd`), así que un
humano pasa con el agente sin esperar. El veredicto llega a
`/twilio/voice/custom/amd_status/:phone`; si es `machine_*` o `fax` se corta la
pata del cliente y la conferencia, y la llamada termina por el flujo normal
con `end_reason = machine` en `meta['dialer']`. Si el agente sale de la
conferencia, también se corta la pata del cliente: de otro modo uno que todavía
timbraba atendería a una sala vacía.

**Claves en `meta['dialer']`**: `external_id` (id del lead, único entre llamadas
activas de la cuenta: un segundo pedido devuelve 409 `already_in_progress`),
`phase` (`awaiting_agent` → `dialing`; si una llamada terminada sigue en
`awaiting_agent`, al cliente no se lo llamó), `requested_at`, `metadata`,
`customer_call_sid`, `dialed_at`, `answered_by` y `end_reason`
(`agent_did_not_join`, `machine`).

**"Atendida"** sigue la misma regla que una saliente manual, donde el agente
también entra primero: `started_at` lo pone sólo el `answered` de la pata del
cliente, y `display_kind` da `no_reply` si no contestó, `failed` si no se llegó a
marcar y `outgoing` si conectó. Un contestador que atendió también conecta y
sale `outgoing`, igual que en una manual; `answered_by` es lo que lo distingue.
### Número que ve el cliente al llamar (caller ID de salida)

Por defecto una saliente sale con el número de la bandeja. Una bandeja puede
usar otro: `voice_caller_id`, guardado en `provider_config` (no es columna,
igual que `voice_language_menu_enabled`) y vacío por defecto, que significa "el
número de la bandeja". Se configura en Ajustes → Voz de la bandeja
(`VoiceConfigurationPage.vue`).

- **Un solo escritor.** `Provider::Twilio::Adapter#call_params` es el único
  lugar que fija el `from` (`voice_caller_id || phone_number`). Las URLs de
  TwiML y de estado siguen yendo por el número propio de la bandeja, así que
  cambiar el `from` no toca el enrutamiento ni los webhooks.
- **Se valida al guardar**, y sólo cuando el valor cambia: tiene que ser el
  número de la bandeja o un caller ID verificado en la cuenta de Twilio de esa
  bandeja (`outgoing_caller_ids`). Si no, Twilio rechaza la llamada con 21210
  recién al marcar, que es el peor momento para enterarse. Si Twilio falla
  *durante el guardado*, la validación lo atrapa (`TwilioError`) y el guardado
  se rechaza con un 422 y un mensaje claro, en vez de un 500.
- **Se guarda en la llamada.** `OutboundCallBuilder` escribe el número usado en
  `calls.meta['caller_id']` y `Call#from_number` de una saliente lo lee de ahí;
  el CSV lo lee de `meta->>'caller_id'`. Una saliente anterior al cambio, sin
  ese dato, sigue mostrando el número de la bandeja.
- **Endpoint**, sólo administradores: `GET
  /custom/api/v1/accounts/:account_id/inboxes/:inbox_id/voice_caller_ids`
  devuelve `{ payload: [{ phone_number, friendly_name }] }` con el número
  propio primero. Una bandeja sin voz responde 422 sin consultar Twilio; un
  error de Twilio responde 502 con su mensaje, nunca una lista vacía.

**Lo que esto no resuelve:** un caller ID verificado es sólo para *salir*.
Las llamadas que el cliente devuelva a ese número llegan a Chatwoot sólo si el
operador del número las desvía a un número Twilio de la misma cuenta; entonces
entran como una entrante normal, con el cliente como `From` y el número desviado
en `ForwardedFrom` (en producción AT&T ya desvía así). Sin desvío caen en el
operador. Los SMS a ese número no llegan a Chatwoot en ningún caso. Además, la
atestación SHAKEN/STIR de un caller ID verificado es B como máximo; para A el
número tiene que estar en Twilio. Portarlo es la solución definitiva; esto es
el puente.

### Aprovisionamiento en Twilio

**No hay que configurar nada a mano en la consola de Twilio.** Al crear el
inbox con voz, `Custom::Twilio::VoiceWebhookSetupService` crea la TwiML App y
configura el número; al apagar la voz, `VoiceTeardownService` borra la app y
limpia los webhooks del número.

Dos campos distintos, dos endpoints distintos, y confundirlos es un error
silencioso:

| Campo en Twilio | Debe apuntar a |
|---|---|
| Manejador principal de voz (`voice_url`) | `/twilio/voice/custom/call/<numero>` |
| Cambios de estado (`status_callback`) | `/twilio/voice/custom/status/<numero>` |

Poner el de status en el manejador principal hace que la llamada entrante
reciba un `204` vacío en vez de TwiML, y Twilio la corta con el error 12300.
La consola lo acepta sin protestar; sólo se nota cuando entra una llamada real.

La TwiML App sirve para las **salientes desde el navegador**; el `voice_url`
del número, para las **entrantes**. Se necesitan las dos.

**Trampas del aprovisionamiento:**

- `provision_twiml_app` arranca con `return if twiml_app_sid.present?`, así que
  **volver a guardar el inbox no repara los webhooks del número**. No existe un
  camino de reparación desde la aplicación: si alguien los edita a mano y los
  rompe, hay que arreglarlos por API o por consola.
- El teardown está registrado como `after_commit ... on: :update, if:
  :voice_disabled?`. **No hay callback de destroy**, así que borrar el inbox
  deja la TwiML App viva y el número apuntando al ambiente viejo, sin avisar.
  Para liberar un número: apagar la voz, verificar contra Twilio que el
  `voice_url` quedó vacío, y recién entonces borrar el inbox.
- Ambos servicios registran los errores y siguen, así que un fallo de red con
  Twilio no interrumpe la operación pero tampoco se nota.

### Mapa de archivos (backend)

| Archivo | Qué hace |
|---|---|
| `config/features.yml` | Flag `channel_voice_brandpatch` en `feature_flags_ext_1` |
| `custom/config/initializers/02_voice_patches.rb` | Punto de entrada de la feature |
| `custom/app/models/custom/call.rb` | Modelo `Custom::Call`: estados, difusión por websocket, URL de grabación, configuración de STUN |
| `custom/app/models/custom/call_ring_attempt.rb` | Turnos de timbre y qué resultados cuentan como perdida |
| `custom/app/models/custom/channel/twilio_sms.rb` | Voz sobre el canal de Twilio: webhooks, timeouts, aprovisionamiento y teardown |
| `custom/app/controllers/custom/twilio/voice_controller.rb` | Los cuatro webhooks públicos que llama Twilio |
| `custom/app/controllers/custom/api/v1/accounts/conference_controller.rb` | Token del SDK, entrar a la conferencia y colgar/declinar |
| `custom/app/controllers/custom/api/v1/accounts/calls_controller.rb` | Listado de llamadas para Informes |
| `custom/app/controllers/custom/api/v1/accounts/call_stats_controller.rb` | Métricas agregadas de Informes |
| `custom/app/controllers/custom/api/v1/accounts/my_call_stats_controller.rb` | Las cifras propias del agente, para su página de Llamadas |
| `custom/app/views/custom/api/v1/accounts/call_stats/csv.csv.erb` | La exportación a CSV de los Informes |
| `custom/app/views/custom/api/v1/accounts/calls/csv.csv.erb` | La exportación a CSV del listado, una fila por llamada |
| `custom/app/controllers/custom/api/v1/accounts/contacts/calls_controller.rb` | Iniciar una llamada saliente a un contacto |
| `custom/app/finders/custom/call_finder.rb` | Filtrado y paginación del listado |
| `custom/app/services/custom/voice/inbound_call_builder.rb` | Crea contacto, conversación y llamada para una entrante |
| `custom/app/services/custom/voice/outbound_call_builder.rb` | Lo mismo para una saliente |
| `custom/app/services/custom/voice/practice_calls_only.rb` | Desde una bandeja Training, solo llamadas a clientes de práctica |
| `custom/app/services/custom/voice/call_router.rb` | Elige el siguiente agente elegible |
| `custom/app/services/custom/voice/call_escalation_service.rb` | Pasa el turno al siguiente agente o manda a cola |
| `custom/app/services/custom/voice/ring_attempt_tracker.rb` | Abre y cierra los turnos de timbre |
| `custom/app/services/custom/voice/call_status/manager.rb` | **Punto de entrada único** para el estado de la llamada |
| `custom/app/services/custom/voice/status_update_service.rb` | Traduce el webhook de status de Twilio |
| `custom/app/services/custom/voice/conference/manager.rb` | Eventos de conferencia: entradas, salidas y fin |
| `custom/app/services/custom/voice/call_message_builder.rb` | El mensaje de la llamada en la conversación |
| `custom/app/services/custom/voice/call_stats_builder.rb` | Agregados para Informes |
| `custom/app/services/custom/voice/recording_status_service.rb` | Recibe el aviso de grabación lista |
| `custom/app/services/custom/twilio/voice_webhook_setup_service.rb` | Crea la TwiML App y configura el número |
| `custom/app/services/custom/twilio/voice_teardown_service.rb` | Borra la TwiML App y limpia el número |
| `custom/app/services/custom/voice/provider/twilio/adapter.rb` | Iniciar llamadas contra la API de Twilio |
| `custom/app/services/custom/voice/provider/twilio/conference_service.rb` | Conferencia: reclamo exclusivo, unir y terminar |
| `custom/app/services/custom/voice/provider/twilio/token_service.rb` | Acuña el JWT del SDK; la identidad es `agent-<id>-account-<id>` |
| `custom/app/services/custom/voice/provider/twilio/recording_attachment_service.rb` | Descarga la grabación y la adjunta |
| `custom/app/jobs/custom/voice/call_ring_timeout_job.rb` | Vence el turno y dispara la escalación |
| `custom/app/jobs/custom/voice/dialer_agent_join_timeout_job.rb` | Libera al agente del dialer que no se unió a tiempo |
| `custom/app/controllers/custom/api/v1/accounts/dialer_calls_controller.rb` | API del dialer: pedir una llamada y leer los resultados |
| `custom/app/views/custom/api/v1/accounts/dialer_calls/index.json.jbuilder` | Resultados del dialer |
| `custom/app/services/custom/voice/dialer_call_builder.rb` | Reserva agente y arma contacto, conversación, llamada y nota |
| `custom/app/services/custom/voice/dialer_customer_leg.rb` | Marca al cliente cuando entra el agente y corta a los contestadores |
| `custom/app/jobs/custom/voice/language_menu_timeout_job.rb` | Cierra a los 30 s una llamada que sigue en el menú de idioma (el cliente colgó ahí) |
| `custom/app/jobs/custom/voice/provider/twilio/recording_attachment_job.rb` | Adjunta la grabación en segundo plano (cola `low`) |
| `custom/app/views/custom/api/v1/accounts/calls/index.json.jbuilder` | Listado de llamadas |
| `custom/app/views/custom/api/v1/models/_call.json.jbuilder` | Serialización de una llamada |

### Mapa de archivos (frontend)

| Archivo | Qué hace |
|---|---|
| `app/javascript/dashboard/featureFlags.js` | Constante del flag |
| `app/javascript/dashboard/api/channel/voice/twilioVoiceClient.js` | Envoltorio del SDK de Twilio Voice |
| `app/javascript/dashboard/api/channel/voice/voiceAPIClient.js` | Cliente de nuestros endpoints |
| `app/javascript/dashboard/composables/useCallSession.js` | Estado de la sesión de llamada en el dashboard |
| `app/javascript/dashboard/helper/voice.js` | Utilidades de formato y estado |
| `app/javascript/dashboard/components-next/call/FloatingCallWidget.vue` | Widget flotante: arrastrable y minimizable |
| `app/javascript/dashboard/components-next/call/MinimizedCallBubble.vue` | La burbuja cuando está minimizado |
| `app/javascript/dashboard/components-next/call/CallCard.vue` | Tarjeta de una llamada dentro del widget |
| `app/javascript/dashboard/components-next/message/bubbles/VoiceCall.vue` | Burbuja de la llamada en la conversación, con el reproductor |
| `app/javascript/dashboard/components-next/Contacts/VoiceCallButton.vue` | Botón para llamar a un contacto |
| `app/javascript/dashboard/routes/dashboard/settings/inbox/channels/Voice.vue` | Alta de un inbox de voz |
| `app/javascript/dashboard/routes/dashboard/settings/inbox/settingsPage/VoiceConfigurationPage.vue` | Configuración del inbox: timeouts y entrantes |
| `app/javascript/dashboard/routes/dashboard/settings/reports/VoiceChannelsReport.vue` | Sección Llamadas en Informes |
| `app/javascript/dashboard/routes/dashboard/settings/reports/components/VoiceMetricCards.vue` | Tarjetas de métricas |
| `app/javascript/dashboard/routes/dashboard/settings/reports/components/VoiceStatsTable.vue` | Tabla por agente |
| `app/javascript/dashboard/routes/dashboard/calls/pages/CallsIndex.vue` | Página de Llamadas del agente: cifras propias, rango y listado |
| `app/javascript/dashboard/components-next/Calls/MyCallMetrics.vue` | La franja de cifras propias |
| `app/javascript/dashboard/api/myCallStats.js` + `stores/myCallStats.js` | Cliente y store de las cifras propias |
| `app/javascript/dashboard/components-next/message/constants.js` | `isMissedInboundVoiceCall`: la regla de "perdida" que comparten la burbuja y el listado |

La posición del widget y si está minimizado se guardan en `localStorage`
(`voiceWidgetPosition`, `voiceWidgetMinimized`), así que sobreviven un
refresco. Al entrar una llamada nueva el widget se expande solo, a propósito.

### Endpoints

**Webhooks públicos** (los llama Twilio, van firmados y se verifica la firma):

```
POST /twilio/voice/custom/call/:phone               TwiML de la llamada
POST /twilio/voice/custom/status/:phone             cambios de estado
POST /twilio/voice/custom/conference_status/:phone  eventos de conferencia
POST /twilio/voice/custom/recording_status/:phone   grabación lista
POST /twilio/voice/custom/amd_status/:phone         veredicto de AMD (dialer)
```

`:phone` es la clave del inbox que da `Channel::TwilioSms#voice_webhook_key`:
los dígitos del número para un inbox de SMS (`18563864418`) y
`whatsapp-<dígitos>` para uno de WhatsApp (`whatsapp-18479158177`). Un número
puede tener a la vez un inbox de SMS y uno de WhatsApp, y así no se confunden;
`set_inbox!` hace el camino inverso. Todas las URLs que se le dan a Twilio o al
SDK del agente salen de esa clave, nunca de `phone_number` directamente.

Una llamada de WhatsApp entra por el mismo flujo que una de teléfono. Twilio
manda `From=whatsapp:+<E.164>` (que es el `source_id` del contacto, pero no un
teléfono) y `CallerName` con el nombre del perfil: el contacto nuevo se crea
con el teléfono sin el prefijo y ese nombre. Los contactos de WhatsApp ya
existentes se reutilizan por su `source_id`, con su conversación.

### Encender la voz en un inbox de WhatsApp

Se enciende igual que en uno de SMS: pestaña Voz del inbox, interruptor y
guardar (`voice_enabled`). Lo que se crea en Twilio lo hace
`Custom::Twilio::WhatsappVoiceService`, nada a mano:

- **Al encender (`connect!`)**: crea una TwiML App (`voice_url` y
  `status_callback` con la clave del inbox) y se la asigna al sender de WhatsApp
  (`POST /v2/Channels/Senders/{XE…}` con `configuration.voice_application_sid`).
  Esa misma app es la que usa el SDK del agente para entrar a la conferencia.
- **Al apagar (`disconnect!`)**: desasigna la app del sender, la borra y limpia
  `twiml_app_sid`.
- **Sólo se escribe `voice_application_sid`.** El webhook de mensajes del sender
  no se toca nunca; por eso los mensajes siguen llegando a donde ya llegaban.
- **Desasignar se hace con `""`, no con `null`**: Twilio lee el `null` como una
  actualización vacía y responde 400 (código 63100).
- **Un sender tiene lugar para una sola app de voz**, y una misma cuenta de
  Twilio puede servir a más de un Chatwoot (dev y producción). Por eso encender
  no pisa un sender que ya apunta a otra app (falla con el mensaje), y apagar
  sólo lo desasigna si todavía apunta a la app de este inbox.
- Si Twilio rechaza la asignación se borra la app recién creada. Si falla al
  desasignar al apagar, no se borra nada y el inbox conserva su `twiml_app_sid`.
- El de WhatsApp no pasa por `incoming_phone_numbers`: no hay número que
  configurar, sólo el sender. Meta se activa aparte, en WhatsApp Manager, y
  Twilio acepta la asignación aunque Meta todavía no lo tenga encendido.
- Ajustes: el timbre, la espera máxima y el menú de idioma funcionan como en SMS.
  El número de salida no aplica: WhatsApp no puede llamar desde un sender +1.

**API del dashboard** (bajo `/api/v1/accounts/:account_id/`):

```
GET    inboxes/:inbox_id/conference/token   token del SDK
POST   inboxes/:inbox_id/conference         entrar a la conferencia
DELETE inboxes/:inbox_id/conference         colgar o declinar
POST   contacts/:id/call                    iniciar una saliente
GET    calls                                listado para Informes
GET    calls/csv                            el mismo listado, una fila por llamada
GET    call_stats                           métricas agregadas
GET    call_stats/csv                       las mismas métricas, en CSV
```

`calls/csv` exige `since` y `until` y rechaza un período de más de
`MAX_EXPORT_DAYS` (31) con un 422. No es arbitrario: medido contra producción,
7 días son 12.100 filas y 2,7 s, 30 días son 55.900 y 10,7 s, y un año es todo
el historial — unas 100.000 filas y cerca de 20 s. Producción corre **un solo
proceso de Puma con cinco hilos**, así que una exportación sin tope ocupa un
quinto de la app durante medio minuto. Más allá de un par de meses lo correcto
es un job en segundo plano que mande el archivo por correo, como ya hace
`Account::ContactsExportJob`.

Reusa `CallFinder#filtered`, que es el scope con todos los filtros y **sin**
paginar. De ahí sale solo: el archivo cubre exactamente las llamadas que la
pantalla estaba mostrando, incluidas las reglas de visibilidad — un agente
exporta las suyas y un administrador las de la cuenta, sin que la exportación
tenga que saber nada de permisos.

El CSV se arma en el servidor y no en el navegador, aunque las filas ya estén
en el store: los nombres de agente son texto que cargan los usuarios, y uno que
empiece con `=`, `+`, `-` o `@` se ejecuta como fórmula al abrir el archivo en
Excel. `CSVSafe` (gema `csv-safe`) es lo que usan todas las exportaciones de la
app contra eso. Lleva todas las columnas del builder, no sólo las del bloque
visible, y números crudos en vez de las cadenas formateadas de la pantalla.

**Motivo y enlace (COM-1394).** Las dos últimas columnas son el motivo de una
llamada perdida y el enlace a su conversación. El motivo sale de los turnos de
timbre (`Custom::Voice::CallsCsvRows#missed_reason_for`), en este orden: sin
ningún turno → "sin agentes disponibles" (nadie en línea y libre, o la cuenta
en pausa; la llamada no guarda cuál de las dos); algún `timeout` → "el agente
no contestó"; algún `rejected` → "rechazada por el agente"; si no, "el cliente
colgó mientras sonaba". En producción, de 1.134 perdidas entrantes en 30 días: 500, 71 y 563
(esas 563, con mediana de 4 s, son el motivo más grande y nadie lo había
pedido). La columna Agente de una perdida nombra solo a quienes se les carga
la pérdida (`MISSED_OUTCOMES`), nunca al que dejó de sonarle porque el cliente
colgó: así el archivo y el informe por agente no se contradicen. Aun así **no
cuadran en cantidades** — el informe cuenta turnos y el archivo cuenta
llamadas no atendidas.

Y uno aparte, bajo `/custom/api/v1/accounts/:account_id/`:

```
GET    my_call_stats                        las cifras del agente que pregunta
POST   inboxes/:inbox_id/dialer_calls       pedir una llamada del dialer
GET    dialer_calls                         resultados del dialer
```

Contrato del dialer (administrador; 404 si la cuenta no tiene
`auto_dialer_brandpatch` o el inbox no es de voz):

- `POST inboxes/:inbox_id/dialer_calls` con `phone_number` (E.164,
  obligatorio), `external_id` (obligatorio), `name`, `note`, `metadata` (hash).
  201 `{ call_id, conversation_id, agent_id, external_id }`; 409 `{ error }` con
  `no_agent_available`, `inbound_waiting`, `paused` o `already_in_progress`;
  422 si falta o está mal un parámetro.
- `GET dialer_calls?updated_since=<epoch o ISO 8601>&page=` devuelve 100 por
  página ordenadas por `updated_at`, con `meta.next_page` y en `payload`:
  `call_id, external_id, metadata, phone_number, status, display_kind, phase,
  answered_by, end_reason, failure_reason, agent_id, agent_name,
  conversation_id, started_at, duration_seconds, created_at, updated_at`.
  `updated_since` es inclusivo y en segundos, así que una fila puede repetirse
  entre dos lecturas: deduplicar por `call_id`.

Va en su propio controlador y no como una acción más de `call_stats` a
propósito: aquél está cerrado entero con `authorize :report, :view?` porque sus
cifras comparan agentes entre sí, y una acción que se saltara esa comprobación
tendría que excepcionarse del `before_action`, dejando el hueco listo para la
siguiente que alguien agregue ahí. En `MyCallStatsController` la regla no tiene
excepciones: la identidad sale de la sesión, la ruta es singular y no acepta un
id, y la respuesta no lleva `totals` — ésos son de nivel bandeja y le contarían
al agente cómo le fue al equipo.

### Bugs encontrados durante el QA (ya corregidos)

Cada uno tiene su PR; se listan porque varios costaron encontrar y describen
trampas que conviene no repetir.

1. **Las grabaciones no se veían y las llamadas se servían desde Enterprise**
   (#37). Tres clientes del frontend apuntaban a los endpoints de
   `enterprise/` en vez de a los nuestros. Incluye una trampa de ActiveStorage
   entre modelos que comparten tabla.

2. **La espera del cliente se reportaba mal y las no atendidas no contaban
   como perdidas** (#38).

3. **El widget se perdía cuando el timbre pasaba al siguiente agente** (#39):
   un agente que ya había contestado veía desaparecer su llamada. La causa era
   que `shouldShowCall` miraba sólo el timbre y no si la llamada era suya.

4. **Borrar un inbox o contestar desde el widget fallaba fuera de la primera
   cuenta** (#40). Se difundía la clave primaria de la conversación en vez de
   su `display_id`, algo que sólo funciona mientras existe una sola cuenta —
   razón por la que **siempre hay que probar con una segunda cuenta en dev**.
   Incluye las reglas de borrado en cascada de las asociaciones de llamadas.

5. **Declinar cortaba la llamada en vez de pasarla, y colgar no quedaba
   registrado** (#41). El `DELETE` del dashboard y el webhook de status de
   Twilio competían por marcar el estado final con menos de 200 ms de
   diferencia; ganaba el webhook y el resultado del agente se perdía en
   silencio. Se resolvió invirtiendo el orden: primero se registra, después se
   desarma la conferencia.

6. **Rechazar y descartar se veían igual** (#50). La ✕ del popup no avisaba al
   servidor, así que la llamada seguía timbrando hasta que expiraba el turno; se
   quitó. Y rechazar sí escalaba bien, pero el frontend marcaba el sid como
   descartado y filtraba todos los eventos posteriores de esa llamada durante el
   resto de la sesión, así que el agente nunca veía que la llamada seguía viva.
   `markCallDismissed` es permanente por sesión: usarlo sólo cuando la llamada
   realmente terminó.

7. **La misma llamada salía "perdida" en Informes y "Llamada finalizada" en la
   conversación** (#51). Cada superficie preguntaba una cosa distinta —una la
   asistencia, la otra el status— y se separaban justo en el caso común de quien
   cuelga mientras timbra. Ver [Qué cuenta como "atendida"](#qué-cuenta-como-atendida).

8. **Un agente no podía ver ni una de sus llamadas perdidas** (#55), así que las
   cifras de su página contradecían el listado de abajo. Dos causas encadenadas:
   la visibilidad pedía una columna que una llamada sin atender tiene vacía, y
   una vez corregida, `filter_by_agent` volvía a aplicar el criterio viejo una
   línea después y la anulaba. Ver [Qué llamadas ve cada agente](#qué-llamadas-ve-cada-agente).

9. **La pata del agente del webhook de voz no verificaba quién entraba.**
   `find_call_for_agent` resolvía la llamada por el `call_sid` que manda el
   navegador, sin mirar quién era. Ahora la identidad del SDK
   (`agent-<id>-account-<id>`, firmada en el token) tiene que ser el
   `accepted_by_agent_id` o el `current_ring_agent_id` de la llamada; si no, se
   devuelve TwiML de colgar. Tomar una llamada de la cola sigue funcionando
   porque `ConferenceController#create` la reclama antes de que el Device marque.

### Pendientes conocidos

- **Borrar un inbox de voz no corre el teardown de Twilio** (ver arriba).
- **Contestar una llamada desde la cola sobrescribe un rechazo previo** del
  mismo agente, así que una decline puede no quedar contada en las métricas.
  Caso borde conocido y aceptado.
- **La duración es inconsistente**: según qué escritor gane, se guarda el total
  de Twilio (que incluye el timbrado) o el tiempo de conversación calculado
  desde `started_at`. Hay que elegir una definición y un escritor autoritativo.
- **Colgar una llamada ya cerrada devuelve 500.**

### Comandos útiles (SSH)

Consulta [el puerto en servicio](../deployment/rollout/README.md#comprobar-el-resultado) y ejecuta
`docker exec -it <contenedor-rails-activo> bundle exec rails runner "..."`.

**Estado del flag en una cuenta:**
```ruby
puts Account.find(ID).feature_enabled?('channel_voice_brandpatch')
```

**Inspeccionar una llamada y sus turnos:**
```ruby
c = Custom::Call.find(ID)
puts "#{c.direction} #{c.status} end_reason=#{c.end_reason} dur=#{c.duration_seconds}"
puts "contesto: #{c.accepted_by_agent&.available_name}"
Custom::CallRingAttempt.where(call_id: c.id).order(:id).each do |a|
  puts "  agente #{a.agent_id} #{a.rang_at} -> #{a.ended_at} #{a.outcome}"
end
```

**Verificar que un inbox quedó bien aprovisionado en Twilio:**
```ruby
ch = Inbox.find(ID).channel
n  = ch.client.incoming_phone_numbers.list(phone_number: ch.phone_number).first
puts "voice_url esperado: #{ch.voice_call_webhook_url}"
puts "voice_url real:     #{n.voice_url}"
puts "status_callback:    #{n.status_callback}"
puts "twiml_app_sid:      #{ch.twiml_app_sid.present? ? 'presente' : 'NULO'}"
```

**Liberar un número correctamente (los dos pasos, en este orden):**
```ruby
ch = Inbox.find(ID).channel
ch.update!(voice_enabled: false)   # dispara el teardown
# verificar que voice_url quedo vacio con el comando anterior
Inbox.find(ID).destroy!
```

**Ver si una llamada entrante llegó al endpoint correcto** (desde el host, no
por `rails runner`):
```bash
grep -E '/twilio/voice/custom/[a-z_]+/NUMERO' /var/log/nginx/access.log | tail
```
Si todas las líneas dicen `/status/` y ninguna `/call/`, el manejador
principal del número está mal configurado.

## Agentes en línea en la barra lateral

Sección "Agentes en línea" en la parte baja de la barra lateral del dashboard
(COM-1757): cualquier usuario logueado ve qué agentes están `online` u
`busy` en este momento (primero en línea, después ocupados, cada grupo en
orden alfabético). Es solo lectura y no tiene feature flag. Carga los agentes
una vez con `agents/get` y la presencia en tiempo real llega por el evento
ActionCable `presence.update` (`helper/actionCable.js` →
`agents/updatePresence`), así que no hay backend propio. El estado
plegado/desplegado se guarda en `localStorage`
(`brandpatch.sidebar.onlineAgents.folded`). Con la barra colapsada muestra
solo el contador, con los nombres en el `title`.

### Mapa de archivos (frontend)

| Archivo | Qué hace |
|---|---|
| `app/javascript/dashboard/components-next/sidebar/SidebarOnlineAgents.vue` | Componente nuevo: lista, contador, plegado y modo colapsado |
| `app/javascript/dashboard/components-next/sidebar/specs/SidebarOnlineAgents.spec.js` | Spec de vitest (orden, filtro, contador, colapsado, plegado) |
| `app/javascript/dashboard/components-next/sidebar/Sidebar.vue` | Core: import + montaje antes del menú de perfil (marcado `[brandpatch]`) |
| `app/javascript/dashboard/i18n/locale/{en,es}/general.json` | Claves `ONLINE_AGENTS_PANEL.TITLE` / `EMPTY` |

## Timeline de disponibilidad de agentes

Timeline de disponibilidad por agente y cuenta en **Informes → Disponibilidad**
(COM-1985). Guarda tramos de estado por agente (`agent_availability_spans`) y los
muestra por día en dos vistas: timeline del equipo (una fila por agente, barra
de 00 a 24 h, totales y tooltip por tramo) y detalle por agente (timeline grande,
tarjetas de totales y tabla de tramos). El registro corre para todas las cuentas
desde el deploy; el feature flag solo controla la API, las rutas y el menú.
El flag queda apagado por defecto.

### Definición de estados

| Estado | Cuándo aplica |
|---|---|
| `available` | Hay heartbeat real reciente del dashboard (dentro de `HEARTBEAT_GRACE = 45.seconds`) y la disponibilidad manual del `AccountUser` es `online`. |
| `busy` | Hay heartbeat real reciente y la disponibilidad manual es `busy`. En v1 `busy` solo se marca manualmente: una llamada en curso no cambia el estado. |
| `offline` | No hay heartbeat reciente (más de 45 s) o la disponibilidad manual es `offline`. |
| `unknown` | No es un estado guardado: es un hueco del rango sin tramo registrado (por ejemplo, antes del deploy o antes del primer evento). `TimelineBuilder` lo rellena al construir la respuesta. |

Para el gráfico se usa la presencia real: el heartbeat del dashboard manda y se
ignora `auto_offline`; el estado manual define si conectado se ve `available`,
`busy` u `offline`.

### Feature flag

`agent_availability_brandpatch` (`config/features.yml`, `column:
feature_flags_ext_1`, `enabled: false`). Se activa/desactiva por cuenta desde
Super Admin → Accounts → editar cuenta → "Agent Availability Timeline
(Brandpatch)", o por consola:

```ruby
account = Account.find(ID)
puts account.feature_enabled?('agent_availability_brandpatch')
account.enable_features!('agent_availability_brandpatch')
account.disable_features!('agent_availability_brandpatch')
```

El registro (`Tracker` + `SweepJob`) no depende del flag: corre para todas las
cuentas desde que se aplica la migración. El flag solo controla el endpoint
(`404` cuando está apagado), las rutas y el ítem "Disponibilidad" del sidebar
(que además exige `administrator` o el permiso `report_manage`). En el frontend
la constante es `AGENT_AVAILABILITY_BRANDPATCH` en `featureFlags.js` y no está
en `PREMIUM_FEATURES`.

### Tabla y modelo

La tabla propia es `agent_availability_spans`:

| Columna | Qué guarda |
|---|---|
| `account_id`, `user_id` | Dueño del tramo, con FK a `accounts` y `users` (obligatorias) |
| `state` | `available`, `busy` u `offline` |
| `started_at` | Inicio del tramo (obligatorio) |
| `ended_at` | Fin del tramo; `NULL` significa que el tramo sigue abierto |
| `created_at`, `updated_at` | Timestamps estándar |

Índices:

- `index_aas_one_open_per_agent`: único parcial por `(account_id, user_id)` con
  `WHERE ended_at IS NULL` — garantiza **un solo tramo abierto por agente y
  cuenta**; los tramos cerrados sí se repiten.
- `index_aas_on_account_user_started_at`: `(account_id, user_id, started_at)`
  para el detalle por agente.
- `index_aas_on_account_started_at`: `(account_id, started_at)` para el timeline
  de todo el equipo.

La migración crea la tabla y, al aplicarse, siembra un tramo abierto `offline`
por cada `AccountUser` existente en ese momento. No hay backfill de historial
anterior al deploy: los días previos se ven como `unknown`.

`Custom::AgentAvailabilitySpan` (`custom/app/models/custom/agent_availability_span.rb`)
valida `state` contra `STATES = %w[available busy offline]`, `started_at` y que
`ended_at >= started_at`; expone el scope `open` (`ended_at: nil`) y asocia
`account`/`user` con `class_name: '::Account'` / `'::User'`.

### Tracker y señales

`Custom::AgentAvailability::Tracker` (`custom/app/services/custom/agent_availability/tracker.rb`)
convierte las señales del dashboard en transiciones:

- **Heartbeat:** `Tracker.heartbeat(account_id:, user_id:)` se llama desde
  `Custom::RoomChannel#subscribed` y `#update_presence` (solo para conexiones
  de tipo `User`; se ignoran contactos). El estado efectivo sale de
  `AccountUser.availability` y el latido en sí ya prueba conexión, así que no
  vuelve a consultar la presencia. El heartbeat se lee del zset de Redis
  `OnlineStatusTracker.presence_key(account_id, 'User')`; `last_heartbeat_at` y
  `connected?` usan la gracia de 45 s (`HEARTBEAT_GRACE`).
- **Cambio manual:** `Tracker.availability_changed(account_user)` se dispara
  desde un `after_commit on: :update` de `Custom::Concerns::AccountUser` cuando
  cambia `availability`. Si el agente está conectado (heartbeat dentro de la
  gracia), pasa al estado manual mapeado (`online` → `available`, `busy` →
  `busy`, `offline` → `offline`); si no, queda `offline`.
- **Alta/baja de miembro:** `account_user_created` abre un tramo `offline` y
  `account_user_destroyed` cierra el tramo abierto. Los hooks viven en
  `Custom::Concerns::AccountUser`; sus métodos privados llevan prefijo
  `brandpatch_` por la regla #3 de `custom/CLAUDE.md`.
- **Transición idempotente:** `Tracker.transition` toma un lock de Redis por
  agente (`brandpatch:agent_availability:<account_id>:<user_id>` con
  `Redis::LockManager`, timeout 5 s). Si el tramo abierto ya tiene el estado
  pedido, no escribe nada; si cambia, en una transacción cierra el abierto en
  `at` y crea uno nuevo abierto con el estado destino. Un heartbeat repetido con
  el mismo estado no genera filas ni cortes.

`RoomChannel` no tiene `prepend_mod_with`, así que
`custom/config/initializers/04_agent_availability_patches.rb` lo prependea bajo
`to_prepare` con `Custom::RoomChannel`. Los errores del tracker en el heartbeat
se loguean con `[BrandPatch][AgentAvailability]` y no se propagan a ActionCable.

### Barrido de desconexión (cron)

`Custom::AgentAvailability::SweepJob` corre cada minuto desde
`config/schedule.yml`:

```yaml
agent_availability_sweep_job:
  cron: '*/1 * * * *'
  class: 'Custom::AgentAvailability::SweepJob'
  queue: scheduled_jobs
```

Recorre solo los tramos abiertos en `available` o `busy` (los `offline` no se
tocan). Para cada uno lee el último heartbeat del zset:

- Si hay heartbeat dentro de la gracia de 45 s, deja el tramo como está.
- Si el último heartbeat existe pero ya venció, cierra el tramo exactamente en
  `last_heartbeat + 45 s` y abre `offline` en ese mismo instante.
- Si Redis no tiene score para el agente, cierra el tramo en el instante del
  barrido (`now`) y abre `offline` ahí mismo.

La transición la hace `Tracker.transition`, así que también es idempotente y
respeta el índice de un solo tramo abierto por agente.

### API del timeline

Endpoint: `GET /custom/api/v1/accounts/:account_id/agent_availability`
(`Custom::Api::V1::Accounts::AgentAvailabilityController#show`, ruta
`resource :agent_availability, only: [:show]` dentro de `namespace :custom` en
`config/routes.rb`).

- Flag apagado → `404` (`ensure_agent_availability_enabled` antes de
  autorizar).
- Autorización: `authorize :report, :view?` (administradores y roles con
  `report_manage`). Sin permiso responde `401`, la convención de Pundit /
  `RequestExceptionHandler` de Chatwoot.
- Parámetros:
  - `since` y `until`: timestamps Unix en segundos, obligatorios, solo dígitos
    positivos y `until >= since`; si faltan o son inválidos responde `422`.
  - `utc_offset`: opcional, minutos al este de UTC (`-new
    Date().getTimezoneOffset()` en el dashboard), se limita a ±840 y se devuelve
    en la respuesta.
  - `agent_id`: opcional; filtra a un agente de la cuenta actual. Si no existe
    o pertenece a otra cuenta responde `404`.
- Respuesta:

```json
{
  "since": 1797566400,
  "until": 1797608214,
  "utc_offset": -240,
  "agents": [
    {
      "id": 1,
      "name": "Nombre Apellido",
      "email": "agente@ejemplo.com",
      "avatar_url": "https://...",
      "spans": [
        {
          "state": "available",
          "started_at": 1797566400,
          "ended_at": 1797608214,
          "duration_seconds": 41814
        }
      ],
      "totals": { "available": 41814, "busy": 0, "offline": 0, "unknown": 0 }
    }
  ]
}
```

`Custom::AgentAvailability::TimelineBuilder` arma la respuesta: calcula el
horizonte como `min(to, Time.current)` (y `from` si el horizonte queda antes),
de modo que el día actual se corta en la hora actual y un día pasado devuelve
el rango completo; consulta los tramos que se solapan con `[from, to]`, los
recorta a segundos del rango, rellena los huecos con `unknown` y suma
`duration_seconds` en `totals` (`available`, `busy`, `offline`, `unknown`).
Incluye todos los `account_users` de la cuenta ordenados por nombre de usuario,
aunque no tengan tramos (se verán como `unknown`/`offline` según corresponda).

El frontend pide el día local completo: `since` = inicio del día local y
`until` = inicio del día siguiente local, ambos calculados con
`getUnixStartOfDay` (date-fns) y enviando `utc_offset`; la barra de 00 a 24 h y
el marcador de hora actual usan esos límites del día, no el `until` recortado
que devuelve la API para hoy. El día seleccionado se guarda en la URL como
`?date=YYYY-MM-DD` y se conserva al ir al detalle y volver.

### Mapa de archivos (backend)

| Archivo | Qué hace |
|---|---|
| `db/migrate/20261217190000_create_agent_availability_spans.rb` | Crea `agent_availability_spans`, índices (incluido el único parcial de tramo abierto) y siembra un `offline` abierto por `AccountUser` existente |
| `custom/app/models/custom/agent_availability_span.rb` | Modelo `Custom::AgentAvailabilitySpan`: validaciones, `STATES`, scope `open`, asociaciones |
| `custom/app/services/custom/agent_availability/tracker.rb` | `Tracker`: heartbeat, cambio manual, alta/baja, transición idempotente con lock Redis, gracia de 45 s |
| `custom/app/services/custom/agent_availability/timeline_builder.rb` | `TimelineBuilder`: recorte, huecos `unknown`, totales, horizonte `now` y armado del JSON |
| `custom/app/jobs/custom/agent_availability/sweep_job.rb` | `SweepJob`: barrido por minuto de tramos `available`/`busy` vencidos |
| `custom/app/channels/custom/room_channel.rb` | Prepend de `RoomChannel`: engancha el heartbeat en `subscribed` y `update_presence` |
| `custom/config/initializers/04_agent_availability_patches.rb` | `RoomChannel.prepend(Custom::RoomChannel)` bajo `to_prepare` |
| `custom/app/models/custom/concerns/account_user.rb` | Hooks `after_commit` de alta, cambio de `availability` y baja de `AccountUser` |
| `custom/app/controllers/custom/api/v1/accounts/agent_availability_controller.rb` | Endpoint `show`, validación de rango/UTC, flag y autorización de reportes |
| `config/features.yml` | Flag `agent_availability_brandpatch` en `feature_flags_ext_1` (`enabled: false`) |
| `config/routes.rb` | `resource :agent_availability, only: [:show]` en `namespace :custom` |
| `config/schedule.yml` | Cron `agent_availability_sweep_job` cada minuto (`scheduled_jobs`) |

### Mapa de archivos (frontend)

| Archivo | Qué hace |
|---|---|
| `app/javascript/dashboard/featureFlags.js` | Constante `AGENT_AVAILABILITY_BRANDPATCH` (`agent_availability_brandpatch`) |
| `app/javascript/dashboard/api/agentAvailability.js` | Cliente `AgentAvailabilityAPI` sobre `/custom/api/v1/accounts/:id/agent_availability` |
| `app/javascript/dashboard/stores/agentAvailability.js` | Store Pinia `agentAvailability` (`fetchTimeline`, `resetTimeline`, token contra respuestas viejas, `utc_offset` automático y `agent_id` opcional) |
| `app/javascript/dashboard/routes/dashboard/settings/reports/reports.routes.js` | Rutas `reports/availability` (`agent_availability_report`) y `reports/availability/:agentId` (`agent_availability_report_detail`) con `meta.featureFlag` y permisos |
| `app/javascript/dashboard/routes/dashboard/settings/reports/AgentAvailabilityReport.vue` | Página: cabecera, selector de día, anterior/siguiente/hoy, estados de carga/error/vacío, `?date=`, cambio equipo/detalle y refresco del marcador de ahora |
| `app/javascript/dashboard/routes/dashboard/settings/reports/components/availability/AvailabilityTeamTimeline.vue` | Vista de equipo: fila por agente, avatar, totales por estado, barra y click al detalle |
| `app/javascript/dashboard/routes/dashboard/settings/reports/components/availability/AvailabilityTimelineBar.vue` | Barra 00–24 h en SVG (sin estilos inline), colores por estado, tooltip y marcador de hora actual |
| `app/javascript/dashboard/routes/dashboard/settings/reports/components/availability/AgentAvailabilityDetail.vue` | Detalle: volver preservando día, agente, timeline grande, tarjetas de totales y tabla de tramos |
| `app/javascript/dashboard/routes/dashboard/settings/reports/helpers/availabilityHelper.js` | Constantes de estados/colores y formateo de duración/horas |
| `app/javascript/dashboard/components-next/sidebar/Sidebar.vue` | Ítem "Disponibilidad" en Reportes; visibilidad resuelta por el `meta` de la ruta |
| `app/javascript/dashboard/i18n/locale/{en,es}/report.json` | Textos `AGENT_AVAILABILITY_REPORT.*` |
| `app/javascript/dashboard/i18n/locale/{en,es}/settings.json` | `SIDEBAR.REPORTS_AVAILABILITY` |

### Verificación rápida en dev

```ruby
account = Account.find(ID)
puts account.feature_enabled?('agent_availability_brandpatch')
account.enable_features!('agent_availability_brandpatch')
account.disable_features!('agent_availability_brandpatch')
```

```ruby
# Tramo abierto y cantidad de tramos de la cuenta
puts Custom::AgentAvailabilitySpan.where(account_id: ID).count
Custom::AgentAvailabilitySpan.where(account_id: ID, ended_at: nil).each do |s|
  puts "abierto user=#{s.user_id} state=#{s.state} desde=#{s.started_at}"
end

# Estado del cron en Sidekiq
job = Sidekiq::Cron::Job.all.find { |j| j.name == 'agent_availability_sweep_job' }
puts job ? [job.cron, job.klass, job.status].join(' | ') : 'cron no encontrado'
```

Probar en dev: activar el flag en una cuenta, entrar a **Informes →
Disponibilidad** y verificar que el agente conectado figura `available`, que al
marcarse `busy` pasa a `busy`, que al cerrar el dashboard y pasar la gracia de
45 s el `SweepJob` cierra el tramo en `último heartbeat + 45 s` y abre
`offline`, y que dos pestañas del mismo agente no generan tramos duplicados.
El día actual debe terminar en la hora actual con el marcador vertical; un día
pasado debe mostrar el rango completo y los huecos como `unknown`. Con el flag
apagado el ítem no aparece y el endpoint responde `404`. Conviene repetir la
prueba en una segunda cuenta para confirmar el aislamiento por cuenta.

## Asistente en vivo

Acompaña al agente mientras atiende un chat o una llamada, dentro de las
pantallas de siempre: una fila sobre la caja de respuesta, una sección en la
columna del contacto, un reloj en la lista de chats y el widget de la llamada.
**El asistente es otro servicio, con su propio repositorio**: acá solo están lo
que se dibuja, los tokens que dicen quién mira y la copia del audio de las
llamadas. Este repositorio es público, así que ninguna regla, texto o dirección
del asistente va acá: todo eso llega en sus respuestas.

Nada de esto puede romper un chat o una llamada: si el asistente no responde, no
aparece ni el botón, y si falla algo al preparar el audio la llamada recibe el
TwiML de siempre.

### Feature flags

Los dos en `config/features.yml`, `column: feature_flags_ext_1`, `enabled: false`:

| Flag | Qué enciende |
|---|---|
| `live_assist_brandpatch` | Todo lo que se ve y los tokens. También el audio de las prácticas de un inbox Training, donde el "cliente" es una IA |
| `live_assist_calls_brandpatch` | El audio de las llamadas con clientes. Solo, sin el anterior, no hace nada |

```ruby
account = Account.find(ID)
account.enable_features!('live_assist_brandpatch')
account.enable_features!('live_assist_calls_brandpatch')
account.disable_features!('live_assist_brandpatch', 'live_assist_calls_brandpatch')
```

**El flag lo enciende para toda la cuenta, no persona por persona.** Quién lo
tiene lo decide el asistente, y en producción lo tiene cada agente desde el
primer momento, con sus llamadas si también está el segundo flag. Un
administrador puede apagar a una persona en "Equipo", al final de la sección. El
dashboard lee los flags al cargar: después de cambiarlos hay que refrescar la
página.

### Dirección y tokens

| Variable | Qué es |
|---|---|
| `LIVE_ASSIST_URL` | La dirección del asistente (`https://<host>/assist/`). El navegador le pregunta en `api/`, debajo de ella, así que el asistente tiene que permitir el origen de este Chatwoot (CORS). Opcional |
| `VOICE_AI_STREAM_URL` | Sin la anterior, se usa el host de esta. Sin ninguna de las dos, todo queda apagado |
| `VOICE_AI_SHARED_SECRET` | El secreto que ya se comparte con el servidor de voz. De acá sale la clave de los tokens |
| `FRONTEND_URL` | La dirección de este Chatwoot, que también entra en la clave. El asistente tiene que tener la misma |

`GET /custom/api/v1/accounts/:account_id/live_assist` devuelve
`{ url, token, expires_at }` (`expires_at` en milisegundos) para el usuario de la
sesión, y `404` con el flag apagado o sin dirección.

Un token es `base64url(JSON) + '.' + base64url(HMAC-SHA256(clave, uso + '.' +
base64url(JSON)))`, con `clave = HMAC-SHA256(VOICE_AI_SHARED_SECRET,
'live-assist:v1:' + FRONTEND_URL)`, sin la barra final. El uso es `panel`
(30 minutos) o `call` (5 minutos, solo se mira al empezar) y va firmado: un token
de uno no sirve para el otro. La dirección está en la clave para que un Chatwoot
de pruebas con el mismo secreto no pueda firmar por el de producción.
`spec/custom/live_assist/token_spec.rb` tiene valores calculados fuera de Ruby;
si se cambia el formato, hay que cambiarlo a la vez en el asistente.

El de `panel` lleva en `inboxes` las bandejas en las que esa persona puede abrir
**cualquier** conversación, según `ConversationPolicy`. Con eso el asistente decide si
le cuenta lo que se habló en otra. Con un rol que solo deja ver las propias, o además
las de nadie, va vacío. Un cambio de rol o de bandejas tarda hasta 30 minutos en
llegar, lo que dura el token.

### El audio de una llamada

1. El asistente dice si las llamadas de esa persona se pueden escuchar, haya o no
   una conversación abierta. Solo entonces `twilioVoiceClient.js` agrega
   `live_assist: '1'` al conectar.
2. `VoiceController#conference_twiml` agrega, antes del `<Dial>` y **solo en la
   pierna del agente**, `<Start><Stream track="both_tracks">` con el token. La
   pista `inbound` es el agente y la `outbound` lo que el agente oye.
3. La pierna del cliente nunca lleva el stream, aunque mande el parámetro.
4. El token dice en `automatic` quién marcó: `true` si fue una máquina, `false` si
   fue una persona o si llamó el cliente, y `null` si no se sabe.

| `automatic` | Llamada | De dónde sale |
|---|---|---|
| `true` | El marcador automático y sus devoluciones | `meta['dialer']`, o el id `dialer-…` |
| `true` | La IA de voz devuelve una llamada, también cuando la pasa a un agente y queda como entrante | `meta['ai_callback_source_id']` |
| `false` | El cliente llamó | `meta['conversation_created']`, que solo escribe `InboundCallBuilder` |
| `false` | Un agente apretó el botón de llamar | `meta['dialled_by_hand']` |
| `null` | Alguien o algo pidió la llamada con un `api_access_token`, o la llamada no lleva ninguna de esas marcas | |

Las marcas se escriben al crear la llamada y nadie las quita. **Si se agrega otra
forma de marcar, tiene que llevar la suya**; mientras no la lleve, sale `null`.

Cualquier error queda en el log como `LIVE_ASSIST_STREAM_FAILED`. Twilio acepta
menos de 500 caracteres por parámetro, contando el nombre: por eso el nombre del
agente va recortado a 80 bytes.

### En la pantalla

- **`LiveAssistSession.vue` es lo único que pregunta.** Se monta una vez en
  `Dashboard.vue`, no dibuja nada y deja lo que sabe en los stores. Los
  componentes usan solo los composables `useLiveAssist*`.
- **Las credenciales del agente no salen de Chatwoot.** El token se le pide a
  Rails con axios; al asistente se le habla con `fetch` y solo con ese token,
  porque los encabezados de axios llevan la sesión.
- Pregunta como mucho una vez cada 2 segundos por pestaña, y cada 5 cuando nadie
  mira. Si el asistente avisa que está por tener algo nuevo (`soon`), vuelve a
  preguntar en el pulso siguiente, nunca con otra pregunta en camino. Al cambiar de
  conversación pregunta enseguida, pero adelantando el turno siguiente, no agregando
  uno.
- **Si el asistente no responde, no hay nada suyo en la pantalla y no es un
  error.** Si deja de responder, a los 12 segundos se avisa y el reloj sigue; a
  los 2 minutos lo que se sabía es viejo y desaparece. Pregunta cada vez menos,
  hasta una vez cada 30 segundos.
- El token se renueva 2 minutos antes de vencer y se pide como mucho una vez cada
  30 segundos. Si lo rechazan siempre (dos secretos distintos), la espera se
  duplica hasta 8 minutos. Un `404` no se repite: es que no hay asistente.
  Al volver la conexión pregunta enseguida. Quién es el agente no se olvida: una
  llamada que empieza en ese momento se escucha igual.
- Una marca se ve al instante y después la corrige la respuesta. Una respuesta que
  salió antes de la marca, o que es de otra conversación, se descarta.
- El pulso sale de un worker, porque el navegador frena los relojes de una pestaña
  que nadie mira. El sonido suena en una sola pestaña, haya leído o no la
  bienvenida, y cada agente lo puede apagar en la sección.
- **En la sección solo se ve lo de ahora**: el reloj y el paso. El resto (los demás
  pasos, qué no decir, lo que no puede faltar) es una línea por tema que se abre, y
  queda como la dejó cada agente (`is_live_assist_<nombre>_open` en sus
  preferencias). Los datos del contacto tienen que seguir a la vista arriba.
- **La nota del último contacto** (`last`) va arriba de la sección: cuándo y cómo fue,
  con quién y hasta tres líneas. Es solo de esta visita del cliente: si una respuesta
  viene sin ella, se va. Si llega después que el resto, espera a que el puntero esté en
  otra parte, para no mover lo que el agente está por pulsar.
- **Entre varias frases aprobadas para el mismo momento, el asistente pone primero la
  que mejor le va a este cliente** y dice en `insteadOf` qué había antes de todas.
  Mientras el agente escribe, después de que usó la que estaba, o a los 3 segundos en
  una llamada, no se cambia, tampoco la segunda vez, hasta que esa deja de ofrecerse.
  La otra queda en la lista de los pasos.
- El número del menú son clientes que esperan demasiado o a los que se les acaba el
  tiempo, y nada más. Un punto, sin número, es un consejo sin leer. En una ventana
  de menos de 768 px no están ni el menú ni la lista: ahí lo dice la fila, con la
  misma lista de quién espera.
- **Los consejos son lo que un supervisor le escribe al agente** sobre un chat o
  una llamada. Una línea en la sección y en el menú dice que hay uno nuevo, pero
  nunca durante una llamada ni con un cliente que espera demasiado, y no suena.
  En la sección va debajo de los botones y mientras tanto deja su hueco, para no
  mover nada de lo que el agente está por pulsar.
- "Leer" y "Consejos" abren el mismo diálogo desde cualquier pantalla. Si entra una
  llamada se cierra solo, porque taparía el botón de contestar.
- Los consejos se piden cada 2 minutos y solo con la pestaña a la vista, aparte de
  la pregunta de siempre. Si fallan, o el asistente es de antes de que existieran,
  no se ve nada y se vuelve a pedir en el turno siguiente.
- Con el diálogo abierto la lista no cambia sola: lo que se lee queda en su lugar.
  Lo que se escribió y no se envió se guarda hasta refrescar la página.
- El reloj de la lista va al lado de la hora, no en la fila de etiquetas, para que
  ninguna tarjeta cambie de alto.
- `is_live_assist_panel_open` es del panel anterior, que cerraba la columna del
  contacto. A quien lo tenía abierto se le abre la columna una sola vez.
- "Usar" escribe en la caja de respuesta solo si esa conversación sigue abierta,
  se puede responder, hay un editor y no está en nota privada.
  `LiveAssistInsert.spec.js` lo prueba con la caja real. El botón no puede
  retener el foco de la caja (`mousedown.prevent`): el borrador se guarda al
  perderlo, y de ahí se sabe si falta un espacio.
- **En una llamada el paso sale en un solo lugar**: en la fila si está abierta la
  conversación de la llamada, y en el widget si el agente está en otra parte.
  Mientras la llamada pide algo, la fila de otro chat se calla.
- El botón del menú está en todas las pantallas: dice quién espera y lleva a la
  sección, también si el agente la plegó o cerró la columna.
- **Cuando el cliente no habla el idioma del agente**, cada frase para decir trae
  debajo lo que quiere decir en el idioma de su Chatwoot. Eso está siempre; lo que
  sigue, solo si el asistente dice que puede (`me.language`).
- **Lo que escribe el cliente se traduce debajo, dentro de su burbuja, y el original
  no se toca.** Se piden de a 10, lo más nuevo primero, y solo por id: el texto no
  sale del navegador. Mientras no llega, o si falla, no se ve nada; se intenta unas
  veces (enseguida si el asistente todavía no leyó el mensaje, más despacio si falló)
  y no más hasta que se vuelve a abrir la conversación. No se traducen notas,
  mensajes del agente ni correos, ni lo que ya tradujo Chatwoot. Cada agente lo
  puede apagar en la sección, por navegador. Quien estaba leyendo el último mensaje
  lo sigue viendo cuando llegan las traducciones.
- **"Dejarlo claro" no envía nada.** Muestra sobre el editor cómo le llega al
  cliente lo que el agente escribió y qué quiere decir, y el agente decide si lo
  pone. La firma no se manda ni se toca. En cuanto cambia lo escrito, la
  conversación o el modo de la caja, desaparece; ya puesto, se puede volver atrás
  mientras siga entero, aunque se escriba algo más alrededor. En una ventana de menos
  de 820 px de alto o de 1280 de ancho el editor se esconde mientras hay una
  respuesta por decidir, porque no entran los dos. Va en el idioma de la llamada, si
  es la de esa conversación, o en el del chat; mientras no se sabe, no hay botón.
- En una llamada la sección tiene además lo último que dijo el cliente, traducido, y
  "¿Cómo lo digo?", que sirve también cuando los dos hablan el mismo idioma. Lo
  escrito se guarda mientras dura la llamada. Va en el idioma del cliente (`speaks`),
  que puede no ser el de las frases que se sugieren (`language`), y el agente lo
  puede cambiar.

### Mapa de archivos (backend)

| Archivo | Qué hace |
|---|---|
| `config/features.yml` | Los dos flags |
| `config/routes.rb` | `resource :live_assist, only: [:show]` en `namespace :custom` |
| `custom/app/controllers/custom/api/v1/accounts/live_assist_controller.rb` | Dirección y token del asistente |
| `custom/app/services/custom/live_assist/address.rb` | Dirección de la página y del stream |
| `custom/app/services/custom/live_assist/token.rb` | Firma de los tokens |
| `custom/app/services/custom/live_assist/call_stream.rb` | Quién se puede escuchar, y el token de una llamada |
| `custom/app/controllers/custom/twilio/voice_controller.rb` | `add_live_assist_stream`, dentro de `conference_twiml` |

### Mapa de archivos (frontend)

| Archivo | Qué hace |
|---|---|
| `app/javascript/dashboard/featureFlags.js` | Constantes `LIVE_ASSIST_BRANDPATCH` y `LIVE_ASSIST_CALLS_BRANDPATCH` |
| `app/javascript/dashboard/api/liveAssist.js` | El token de Rails y las preguntas al asistente |
| `app/javascript/dashboard/helper/liveAssist.js` | Qué se muestra y cuándo avisa: funciones puras |
| `app/javascript/dashboard/helper/liveAssistSound.js` | El sonido, una vez entre todas las pestañas |
| `app/javascript/dashboard/stores/liveAssist.js` | Lo que se sabe: quién mira, el chat, la llamada y los relojes |
| `app/javascript/dashboard/stores/liveAssistAdvice.js` | Los consejos de los supervisores y lo que se está respondiendo |
| `app/javascript/dashboard/stores/liveAssistTranslation.js` | Las traducciones de lo que escribe y dice el cliente: qué falta, cuándo se pide y cuándo se deja |
| `app/javascript/dashboard/stores/liveAssistClear.js` | Lo que se pidió dejar claro, en la caja de respuesta y en la llamada |
| `app/javascript/dashboard/composables/useLiveAssist*.js` | Lo único que usan los componentes |
| `app/javascript/dashboard/composables/useMessagesBottom.js` | Que el último mensaje siga a la vista cuando algo crece debajo o adentro |
| `app/javascript/dashboard/components/liveAssist/LiveAssistSession.vue` | Pregunta, avisa y dice si las llamadas se escuchan |
| `app/javascript/dashboard/components/liveAssist/` | El resto es lo que se ve: la fila, la sección, el reloj de la lista, el botón y los diálogos |
| `app/javascript/dashboard/composables/useUISettings.js` | La sección, primera en el orden de la columna |
| `app/javascript/dashboard/constants/localStorage.js` | El sonido, la bienvenida y la traducción apagada, por navegador |
| `app/javascript/dashboard/routes/dashboard/Dashboard.vue` | Monta la sesión y el diálogo de los consejos |
| `app/javascript/dashboard/components/widgets/conversation/MessagesView.vue` | Monta la fila sobre la caja de respuesta |
| `app/javascript/dashboard/components-next/message/bubbles/Text/Index.vue` | Monta la traducción en la burbuja del cliente |
| `app/javascript/dashboard/components/widgets/conversation/ReplyBox.vue` y `app/javascript/dashboard/components/widgets/WootWriter/ReplyBottomPanel.vue` | "Dejarlo claro": lo que se ve sobre el editor, y el botón |
| `app/javascript/dashboard/routes/dashboard/conversation/ContactPanel.vue` | Monta la sección en la columna del contacto |
| `app/javascript/dashboard/components/widgets/conversation/ConversationCard.vue` y `app/javascript/dashboard/components-next/Conversation/ConversationCard/ConversationCardExpanded.vue` | El reloj en la lista, angosta y ancha |
| `app/javascript/dashboard/components-next/sidebar/Sidebar.vue` | Monta el botón del menú |
| `app/javascript/dashboard/components-next/call/FloatingCallWidget.vue` | Qué decir en la llamada desde otra pantalla. Si crece, sube, y no pierde el lugar que eligió el agente |
| `app/javascript/dashboard/components/widgets/conversation/ConversationSidebar.vue` | En pantallas chicas, un clic en un diálogo no cierra la columna |
| `app/javascript/dashboard/api/channel/voice/twilioVoiceClient.js` | `live_assist` en los parámetros de la llamada |
| `app/javascript/dashboard/i18n/locale/{en,es}/general.json` | Textos `LIVE_ASSIST.*` |

### Verificación rápida en dev

```ruby
puts Custom::LiveAssist::Address.panel_url.inspect   # nil = no hay asistente configurado
puts Custom::LiveAssist::Address.stream_url.inspect
```

Con el flag apagado no hay nada en la pantalla, no se pide nada a `/live_assist` y
el endpoint responde `404`. Con el flag encendido, todo aparece en cuanto el
asistente responde. Para el audio, probar primero en un inbox Training, que no necesita el
segundo flag, y mirar en el Inspector de Twilio que el TwiML de la pierna del
agente trae `<Start>` y la del cliente no.
