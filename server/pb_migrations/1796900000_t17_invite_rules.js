/// <reference path="../pb_data/types.d.ts" />
// T17 (security hardening): invites were visible to, and deletable by, the admin of ANY
// household. An admin of another household could read open invite codes and use them to join a
// foreign household. Restrict list/view/delete to admins of the inviting admin's household.

migrate(
  (app) => {
    const invites = app.findCollectionByNameOrId('invites');
    const rule =
      '@request.auth.role = "admin" && @request.auth.household != "" && ' +
      'created_by.household = @request.auth.household';
    invites.listRule = rule;
    invites.viewRule = rule;
    invites.deleteRule = rule;
    app.save(invites);
  },
  (app) => {
    const invites = app.findCollectionByNameOrId('invites');
    const rule = '@request.auth.role = "admin"';
    invites.listRule = rule;
    invites.viewRule = rule;
    invites.deleteRule = rule;
    app.save(invites);
  },
);
