/// <reference path="../pb_data/types.d.ts" />
// Account deletion and household member management (T10, ACC-5, ACC-7).

// POST /api/sumlife/account/delete { password } — removes all own records and the user. 204.
routerAdd(
  'POST',
  '/api/sumlife/account/delete',
  (e) => {
    const account = require(`${__hooks}/lib/account.js`);
    const body = e.requestInfo().body || {};
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password) {
      throw new BadRequestError(account.ERRORS.password_required, {
        password: new ValidationError('required', account.ERRORS.password_required),
      });
    }
    if (!e.auth.validatePassword(password)) {
      throw new BadRequestError(account.ERRORS.invalid_password, {
        password: new ValidationError('invalid_password', account.ERRORS.invalid_password),
      });
    }
    const result = account.deleteUserAndData($app, e.auth.id);
    $app.logger().info('Account deleted', 'user', e.auth.id, 'result', JSON.stringify(result));
    return e.noContent(204);
  },
  $apis.requireAuth('users'),
);

// DELETE /api/sumlife/household/members/{id} — the admin removes a member and all their data.
routerAdd(
  'DELETE',
  '/api/sumlife/household/members/{id}',
  (e) => {
    const account = require(`${__hooks}/lib/account.js`);
    const found = account.findManagedMember($app, e.auth, e.request.pathValue('id'));
    if (found.error) {
      throw new ApiError(found.status, account.ERRORS[found.error], {
        code: new ValidationError(found.error, account.ERRORS[found.error]),
      });
    }
    const result = account.deleteUserAndData($app, found.member.id);
    $app
      .logger()
      .info(
        'Member removed',
        'by',
        e.auth.id,
        'member',
        found.member.id,
        'result',
        JSON.stringify(result),
      );
    return e.noContent(204);
  },
  $apis.requireAuth('users'),
);

// POST /api/sumlife/household/members/{id}/reset-password — the admin sets a temporary password.
// Returns { password } once (not stored in plain text anywhere). The member's sessions end.
routerAdd(
  'POST',
  '/api/sumlife/household/members/{id}/reset-password',
  (e) => {
    const account = require(`${__hooks}/lib/account.js`);
    const found = account.findManagedMember($app, e.auth, e.request.pathValue('id'));
    if (found.error) {
      throw new ApiError(found.status, account.ERRORS[found.error], {
        code: new ValidationError(found.error, account.ERRORS[found.error]),
      });
    }
    const password = account.generateTempPassword((length, alphabet) =>
      $security.randomStringWithAlphabet(length, alphabet),
    );
    const member = found.member;
    member.setPassword(password);
    $app.save(member);
    $app.logger().info('Member password reset', 'by', e.auth.id, 'member', member.id);
    return e.json(200, { password: password });
  },
  $apis.requireAuth('users'),
);
