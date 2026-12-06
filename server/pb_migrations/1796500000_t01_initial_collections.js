/// <reference path="../pb_data/types.d.ts" />
// T01: creates every collection from docs/architecture.md with fields and access rules.
// Later tasks add fields through new migrations; never edit this file after merge.

migrate(
  (app) => {
    const OWNER = 'owner = @request.auth.id';
    const SYNC_RULES = {
      listRule: OWNER,
      viewRule: OWNER,
      createRule: '@request.auth.id != "" && @request.body.owner = @request.auth.id',
      // stricter than the contract: an update may not move a record to another owner
      updateRule:
        OWNER + ' && (@request.body.owner:isset = false || @request.body.owner = @request.auth.id)',
      deleteRule: OWNER,
    };
    const DATE_PATTERN = '^\\d{4}-\\d{2}-\\d{2}$';

    const autodates = () => [
      { type: 'autodate', name: 'created', onCreate: true, onUpdate: false },
      { type: 'autodate', name: 'updated', onCreate: true, onUpdate: true },
    ];
    const syncFields = (usersId, ownerRequired) => [
      {
        type: 'relation',
        name: 'owner',
        required: ownerRequired,
        collectionId: usersId,
        maxSelect: 1,
        cascadeDelete: true,
      },
      { type: 'number', name: 'modified_at', onlyInt: true, min: 0 },
      { type: 'bool', name: 'deleted' },
    ];
    const text = (name, opts) => Object.assign({ type: 'text', name: name, max: 500 }, opts || {});
    const num = (name, opts) => Object.assign({ type: 'number', name: name }, opts || {});
    const bool = (name) => ({ type: 'bool', name: name });
    const json = (name, opts) =>
      Object.assign({ type: 'json', name: name, maxSize: 1000000 }, opts || {});
    const select = (name, values, opts) =>
      Object.assign({ type: 'select', name: name, values: values, maxSelect: 1 }, opts || {});
    const date = (name, opts) =>
      text(name, Object.assign({ pattern: DATE_PATTERN, min: 10, max: 10 }, opts || {}));
    const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'];
    const UNITS = ['g', 'ml', 'piece', 'serving'];

    const create = (def) => {
      const c = new Collection(def);
      app.save(c);
      return c;
    };
    const synced = (name, fields, extra) => {
      const indexes = [
        'CREATE INDEX idx_' + name + '_owner_updated ON ' + name + ' (owner, updated)',
      ].concat((extra && extra.indexes) || []);
      return create(
        Object.assign({ type: 'base', name: name }, SYNC_RULES, (extra && extra.rules) || {}, {
          fields: syncFields(users.id, true).concat(fields, autodates()),
          indexes: indexes,
        }),
      );
    };

    // ------------------------------------------------------------ households + users
    const households = create({
      type: 'base',
      name: 'households',
      listRule: 'id = @request.auth.household',
      viewRule: 'id = @request.auth.household',
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [text('name', { max: 100 })].concat(autodates()),
    });

    const users = app.findCollectionByNameOrId('users');
    users.listRule = 'id = @request.auth.id';
    users.viewRule = 'id = @request.auth.id';
    // self-registration is disabled; T02's /api/sumlife/register creates users
    users.createRule = null;
    users.updateRule =
      'id = @request.auth.id && @request.body.role:isset = false && @request.body.household:isset = false';
    users.deleteRule = null;
    if (!users.fields.getByName('name'))
      users.fields.add(new TextField({ name: 'name', max: 255 }));
    users.fields.add(new SelectField({ name: 'role', values: ['admin', 'member'], maxSelect: 1 }));
    users.fields.add(
      new RelationField({
        name: 'household',
        collectionId: households.id,
        maxSelect: 1,
        cascadeDelete: false,
      }),
    );
    app.save(users);

    // ------------------------------------------------------------ synced collections
    synced(
      'profiles',
      [
        num('birth_year', { onlyInt: true, min: 0, max: 2100 }),
        select('sex', ['female', 'male', 'diverse']),
        num('height_cm', { min: 0, max: 300 }),
        select('activity', ['sedentary', 'light', 'moderate', 'active', 'very_active']),
        select('goal', ['lose', 'maintain', 'gain', 'balanced']),
        num('pace_kg_week', { min: 0, max: 2 }),
        bool('show_calories'),
        bool('no_numbers'),
        select('activity_adjust', ['off', 'half', 'full']),
        select('macro_mode', ['grams', 'percent']),
        json('sources', { maxSize: 10000 }),
        bool('onboarded'),
      ],
      { indexes: ['CREATE UNIQUE INDEX idx_profiles_owner ON profiles (owner)'] },
    );

    synced(
      'targets',
      [
        date('valid_from', { required: true }),
        num('kcal', { min: 0 }),
        num('protein_g', { min: 0 }),
        num('carbs_g', { min: 0 }),
        num('fat_g', { min: 0 }),
        num('fibre_g', { min: 0 }),
        select('day_type', ['all', 'training', 'rest'], { required: true }),
      ],
      { indexes: ['CREATE INDEX idx_targets_owner_valid_from ON targets (owner, valid_from)'] },
    );

    // foods: owner empty = global catalog (readable by every signed-in user, written by hooks only)
    const foods = create({
      type: 'base',
      name: 'foods',
      listRule: '@request.auth.id != "" && (owner = "" || owner = @request.auth.id)',
      viewRule: '@request.auth.id != "" && (owner = "" || owner = @request.auth.id)',
      createRule: SYNC_RULES.createRule,
      updateRule: SYNC_RULES.updateRule,
      deleteRule: SYNC_RULES.deleteRule,
      fields: syncFields(users.id, false).concat(
        [
          select('source', ['off', 'usda', 'user', 'ai'], { required: true }),
          text('source_id', { max: 100 }),
          text('barcode', { max: 32 }),
          text('name_de', { required: true, max: 300 }),
          text('brand', { max: 200 }),
          select('base_unit', ['g', 'ml'], { required: true }),
          json('nutrients_per_100', { required: true, maxSize: 20000 }),
          json('servings', { maxSize: 20000 }),
          json('allergens', { maxSize: 10000 }),
          json('diet_flags', { maxSize: 10000 }),
          text('image_url', { max: 1000 }),
          bool('verified'),
          text('search_text', { max: 2000 }),
        ],
        autodates(),
      ),
      indexes: [
        'CREATE INDEX idx_foods_owner_updated ON foods (owner, updated)',
        'CREATE INDEX idx_foods_barcode ON foods (barcode)',
        'CREATE INDEX idx_foods_source ON foods (source, source_id)',
      ],
    });

    const recipes = synced('recipes', [
      text('name', { required: true, max: 300 }),
      num('yield_servings', { min: 0 }),
      json('items'),
      json('nutrients_per_serving', { maxSize: 20000 }),
      text('source_url', { max: 2000 }),
    ]);

    synced('meal_templates', [
      text('name', { required: true, max: 300 }),
      select('meal', MEALS, { required: true }),
      json('items'),
    ]);

    synced(
      'log_entries',
      [
        date('date', { required: true }),
        select('meal', MEALS, { required: true }),
        num('logged_at', { onlyInt: true, min: 0 }),
        {
          type: 'relation',
          name: 'food',
          collectionId: foods.id,
          maxSelect: 1,
          cascadeDelete: false,
        },
        {
          type: 'relation',
          name: 'recipe',
          collectionId: recipes.id,
          maxSelect: 1,
          cascadeDelete: false,
        },
        text('name', { required: true, max: 300 }),
        num('quantity', { min: 0 }),
        select('unit', UNITS, { required: true }),
        num('grams', { min: 0 }),
        json('nutrients', { required: true, maxSize: 20000 }),
        select(
          'input_method',
          [
            'search',
            'barcode',
            'photo',
            'text',
            'voice',
            'quick_add',
            'copy',
            'recipe',
            'template',
          ],
          { required: true },
        ),
      ],
      { indexes: ['CREATE INDEX idx_log_entries_owner_date ON log_entries (owner, date)'] },
    );

    synced(
      'weight_entries',
      [
        num('measured_at', { onlyInt: true, min: 0 }),
        num('weight_kg', { min: 0, max: 700 }),
        num('body_fat_pct', { min: 0, max: 100 }),
        num('muscle_mass_kg', { min: 0, max: 700 }),
        select('source', ['manual', 'health_connect', 'csv'], { required: true }),
        text('external_id', { max: 200 }),
      ],
      {
        indexes: [
          'CREATE INDEX idx_weight_entries_owner_external ON weight_entries (owner, external_id)',
        ],
      },
    );

    synced('water_entries', [date('date', { required: true }), num('ml', { min: 0 })], {
      indexes: ['CREATE INDEX idx_water_entries_owner_date ON water_entries (owner, date)'],
    });

    synced('reminders', [
      select('meal', MEALS, { required: true }),
      text('local_time', { required: true, pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', max: 5 }),
      bool('enabled'),
    ]);

    synced(
      'activity_days',
      [
        date('date', { required: true }),
        num('active_kcal', { min: 0 }),
        num('total_kcal', { min: 0 }),
        num('steps', { onlyInt: true, min: 0 }),
        select('source', ['manual', 'health_connect'], { required: true }),
        text('external_id', { max: 200 }),
      ],
      {
        indexes: [
          'CREATE INDEX idx_activity_days_owner_date ON activity_days (owner, date)',
          'CREATE INDEX idx_activity_days_owner_external ON activity_days (owner, external_id)',
        ],
      },
    );

    synced(
      'workouts',
      [
        num('start', { onlyInt: true, min: 0 }),
        num('end', { onlyInt: true, min: 0 }),
        text('type', { max: 100 }),
        num('kcal', { min: 0 }),
        num('distance_m', { min: 0 }),
        select('source', ['manual', 'health_connect'], { required: true }),
        text('external_id', { max: 200 }),
      ],
      {
        indexes: ['CREATE INDEX idx_workouts_owner_external ON workouts (owner, external_id)'],
      },
    );

    // ------------------------------------------------------------ server-only collections
    const ownerField = {
      type: 'relation',
      name: 'owner',
      required: true,
      collectionId: users.id,
      maxSelect: 1,
      cascadeDelete: true,
    };

    create({
      type: 'base',
      name: 'push_subscriptions',
      listRule: OWNER,
      viewRule: OWNER,
      createRule: null, // via POST /api/sumlife/push/subscribe (T13)
      updateRule: null,
      deleteRule: OWNER,
      fields: [
        ownerField,
        text('endpoint', { required: true, max: 2000 }),
        json('keys', { required: true, maxSize: 5000 }),
        text('tz', { max: 100 }),
      ].concat(autodates()),
      indexes: [
        'CREATE UNIQUE INDEX idx_push_subscriptions_endpoint ON push_subscriptions (endpoint)',
      ],
    });

    create({
      type: 'base',
      name: 'invites',
      listRule: '@request.auth.role = "admin"',
      viewRule: '@request.auth.role = "admin"',
      createRule: null, // via POST /api/sumlife/invites (T02)
      updateRule: null,
      deleteRule: '@request.auth.role = "admin"',
      fields: [
        text('code', { required: true, max: 64 }),
        {
          type: 'relation',
          name: 'created_by',
          required: true,
          collectionId: users.id,
          maxSelect: 1,
          cascadeDelete: true,
        },
        { type: 'date', name: 'expires_at', required: true },
        {
          type: 'relation',
          name: 'used_by',
          collectionId: users.id,
          maxSelect: 1,
          cascadeDelete: false,
        },
      ].concat(autodates()),
      indexes: ['CREATE UNIQUE INDEX idx_invites_code ON invites (code)'],
    });

    create({
      type: 'base',
      name: 'share_links',
      listRule: OWNER,
      viewRule: OWNER,
      createRule: null, // via POST /api/sumlife/share-links (T16)
      updateRule: null,
      deleteRule: OWNER,
      fields: [
        ownerField,
        text('token', { required: true, max: 128 }),
        { type: 'date', name: 'expires_at', required: true },
        date('from_date', { required: true }),
        date('to_date', { required: true }),
      ].concat(autodates()),
      indexes: ['CREATE UNIQUE INDEX idx_share_links_token ON share_links (token)'],
    });
  },
  (app) => {
    const names = [
      'share_links',
      'invites',
      'push_subscriptions',
      'workouts',
      'activity_days',
      'reminders',
      'water_entries',
      'weight_entries',
      'log_entries',
      'meal_templates',
      'recipes',
      'foods',
      'targets',
      'profiles',
    ];
    for (const name of names) {
      const c = app.findCollectionByNameOrId(name);
      app.delete(c);
    }
    const users = app.findCollectionByNameOrId('users');
    users.fields.removeByName('role');
    users.fields.removeByName('household');
    app.save(users);
    app.delete(app.findCollectionByNameOrId('households'));
  },
);
