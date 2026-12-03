<?php
declare(strict_types=1);

require __DIR__ . '/config.php';

$isSecure = isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => $isSecure,
    'httponly' => true,
    'samesite' => 'Strict',
]);
session_start();

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function respond(array $data, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function requireMethod(string $expected): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== $expected) {
        header('Allow: ' . $expected);
        respond(['error' => 'Method not allowed.'], 405);
    }
}

function requestBody(): array
{
    $decoded = json_decode((string) file_get_contents('php://input'), true);
    if (!is_array($decoded)) {
        respond(['error' => 'Request body must be valid JSON.'], 400);
    }
    return $decoded;
}

function requireAuthenticated(): void
{
    if (empty($_SESSION['account_type'])) {
        if (!empty($_SESSION['user_id'])) {
            $_SESSION['account_type'] = 'manager';
        } elseif (!empty($_SESSION['tenant_id'])) {
            $_SESSION['account_type'] = 'tenant';
        }
    }
    if (!in_array($_SESSION['account_type'] ?? '', ['manager', 'tenant'], true)) {
        respond(['error' => 'Please sign in to continue.'], 401);
    }
}

function requireManager(): void
{
    requireAuthenticated();
    if ($_SESSION['account_type'] !== 'manager') {
        respond(['error' => 'This action is only available to house managers.'], 403);
    }
}

function requireTenant(): void
{
    requireAuthenticated();
    if ($_SESSION['account_type'] !== 'tenant') {
        respond(['error' => 'This action is only available to tenants.'], 403);
    }
}

function requireCsrfToken(): void
{
    $provided = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    $expected = $_SESSION['csrf_token'] ?? '';
    if (!is_string($provided) || !is_string($expected) || $expected === '' || !hash_equals($expected, $provided)) {
        respond(['error' => 'Your session expired. Please sign in again.'], 419);
    }
}

function sendProfilePicture(?array $picture): void
{
    if (!$picture || empty($picture['profile_picture_path'])) {
        respond(['error' => 'No profile picture is set.'], 404);
    }

    $relativePath = str_replace(['/', '\\'], DIRECTORY_SEPARATOR, (string) $picture['profile_picture_path']);
    $allowedPrefix = 'uploads' . DIRECTORY_SEPARATOR . 'profile_pictures' . DIRECTORY_SEPARATOR;
    $savedName = str_starts_with($relativePath, $allowedPrefix)
        ? substr($relativePath, strlen($allowedPrefix))
        : '';
    $allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (
        $savedName === ''
        || basename($savedName) !== $savedName
        || preg_match('/^profile_[0-9]+_[a-f0-9]{24}\.(jpg|png|webp)$/D', $savedName) !== 1
        || !in_array($picture['profile_picture_type'], $allowedTypes, true)
    ) {
        respond(['error' => 'The profile picture path is invalid.'], 404);
    }

    $filePath = __DIR__ . DIRECTORY_SEPARATOR . $relativePath;
    if (!is_file($filePath)) {
        respond(['error' => 'The profile picture could not be found.'], 404);
    }

    header('Content-Type: ' . (string) $picture['profile_picture_type']);
    header('Content-Length: ' . (string) filesize($filePath));
    header('Cache-Control: private, max-age=60');
    header('X-Content-Type-Options: nosniff');
    header('Content-Disposition: inline; filename="profile-picture"');
    readfile($filePath);
    exit;
}

function getPaymentRows(PDO $connection, int $limit): array
{
    $statement = $connection->prepare(
        "SELECT p.id, t.name AS tenant, COALESCE(r.room_number, 'Unassigned') AS room,
                DATE_FORMAT(p.due_date, '%b %d, %Y') AS due,
                p.amount AS rent,
                p.payment_method, p.reference_number, p.payment_note,
                p.attachment_name, p.attachment_path, p.attachment_type, p.attachment_size,
                DATE_FORMAT(p.submitted_at, '%b %d, %Y %h:%i %p') AS submitted,
                CASE
                    WHEN p.status = 'paid' THEN 'Paid'
                    WHEN p.due_date < CURRENT_DATE() THEN 'Overdue'
                    ELSE 'Due soon'
                END AS status
         FROM payments p
         INNER JOIN tenants t ON t.id = p.tenant_id
         LEFT JOIN rooms r ON r.id = t.room_id
         ORDER BY p.due_date DESC, p.id DESC
         LIMIT :row_limit"
    );
    $statement->bindValue('row_limit', $limit, PDO::PARAM_INT);
    $statement->execute();
    return $statement->fetchAll();
}

$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($action === 'session') {
    requireMethod('GET');
    if (empty($_SESSION['account_type']) && !empty($_SESSION['user_id'])) {
        $_SESSION['account_type'] = 'manager';
    }
    $authenticated = in_array($_SESSION['account_type'] ?? '', ['manager', 'tenant'], true);
    respond([
        'authenticated' => $authenticated,
        'user' => $authenticated ? [
            'name' => $_SESSION['user_name'],
            'email' => $_SESSION['user_email'],
            'role' => $_SESSION['user_role'],
            'account_type' => $_SESSION['account_type'],
            'has_profile_picture' => !empty($_SESSION['has_profile_picture']),
            'preferred_city' => $_SESSION['preferred_city'] ?? '',
            'timezone' => $_SESSION['timezone'] ?? 'Asia/Manila',
            'date_time_format' => $_SESSION['date_time_format'] ?? 'dd/MM/yyyy HH:mm',
        ] : null,
        'csrf_token' => $authenticated ? ($_SESSION['csrf_token'] ?? null) : null,
    ]);
}

if ($action === 'login') {
    requireMethod('POST');
    $body = requestBody();
    $email = strtolower(trim((string) ($body['email'] ?? '')));
    $password = (string) ($body['password'] ?? '');
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $password === '') {
        respond(['error' => 'Enter a valid email address and password.'], 400);
    }

    try {
        $connection = database();
        $statement = $connection->prepare(
            'SELECT id, name, email, password_hash, role, profile_picture_path,
                    preferred_city, timezone, date_time_format
             FROM users WHERE email = :email LIMIT 1'
        );
        $statement->execute(['email' => $email]);
        $user = $statement->fetch();
        if ($user && password_verify($password, $user['password_hash'])) {
            session_regenerate_id(true);
            $_SESSION['account_type'] = 'manager';
            $_SESSION['user_id'] = (int) $user['id'];
            $_SESSION['user_name'] = $user['name'];
            $_SESSION['user_email'] = $user['email'];
            $_SESSION['user_role'] = $user['role'];
            $_SESSION['has_profile_picture'] = !empty($user['profile_picture_path']);
            $_SESSION['preferred_city'] = $user['preferred_city'];
            $_SESSION['timezone'] = $user['timezone'];
            $_SESSION['date_time_format'] = $user['date_time_format'];
            unset($_SESSION['tenant_id']);
            $_SESSION['csrf_token'] = bin2hex(random_bytes(32));

            respond([
                'user' => [
                    'name' => $user['name'],
                    'email' => $user['email'],
                    'role' => $user['role'],
                    'account_type' => 'manager',
                    'has_profile_picture' => !empty($user['profile_picture_path']),
                    'preferred_city' => $user['preferred_city'],
                    'timezone' => $user['timezone'],
                    'date_time_format' => $user['date_time_format'],
                ],
                'csrf_token' => $_SESSION['csrf_token'],
            ]);
        }

        $tenantStatement = $connection->prepare(
            'SELECT t.id, t.name, t.email, ta.password_hash, ta.profile_picture_path,
                    ta.preferred_city, ta.timezone, ta.date_time_format
             FROM tenants t
             INNER JOIN tenant_accounts ta ON ta.tenant_id = t.id
             WHERE t.email = :email AND t.active = 1'
        );
        $tenantStatement->execute(['email' => $email]);
        $tenant = null;
        foreach ($tenantStatement->fetchAll() as $candidate) {
            if (password_verify($password, $candidate['password_hash'])) {
                $tenant = $candidate;
                break;
            }
        }
        if (!$tenant) {
            respond(['error' => 'Email or password is incorrect.'], 401);
        }

        session_regenerate_id(true);
        $_SESSION['account_type'] = 'tenant';
        $_SESSION['tenant_id'] = (int) $tenant['id'];
        $_SESSION['user_name'] = $tenant['name'];
        $_SESSION['user_email'] = $tenant['email'];
        $_SESSION['user_role'] = 'Tenant';
        $_SESSION['has_profile_picture'] = !empty($tenant['profile_picture_path']);
        $_SESSION['preferred_city'] = $tenant['preferred_city'];
        $_SESSION['timezone'] = $tenant['timezone'];
        $_SESSION['date_time_format'] = $tenant['date_time_format'];
        unset($_SESSION['user_id']);
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));

        respond([
            'user' => [
                'name' => $tenant['name'],
                'email' => $tenant['email'],
                'role' => 'Tenant',
                'account_type' => 'tenant',
                'has_profile_picture' => !empty($tenant['profile_picture_path']),
                'preferred_city' => $tenant['preferred_city'],
                'timezone' => $tenant['timezone'],
                'date_time_format' => $tenant['date_time_format'],
            ],
            'csrf_token' => $_SESSION['csrf_token'],
        ]);
    } catch (DatabaseConnectionException $exception) {
        error_log('Boarding House MySQL connection failed: ' . $exception->getPrevious()->getMessage());
        respond(['error' => 'Cannot connect to MySQL. Check config.php and make sure MySQL is running.'], 503);
    } catch (Throwable $exception) {
        error_log('Boarding House login failed: ' . $exception->getMessage());
        respond(['error' => 'Unable to sign in right now. Please try again.'], 500);
    }
}

if ($action === 'accept_invitation') {
    requireMethod('POST');
    $body = requestBody();
    $token = (string) ($body['token'] ?? '');
    $password = (string) ($body['password'] ?? '');
    if (preg_match('/^[a-f0-9]{64}$/D', $token) !== 1) {
        respond(['error' => 'This invitation link is invalid or has expired.'], 400);
    }
    if (strlen($password) < 12 || strlen($password) > 200) {
        respond(['error' => 'Choose a password from 12 to 200 characters.'], 400);
    }

    try {
        $connection = database();
        $connection->beginTransaction();
        $invitationStatement = $connection->prepare(
            'SELECT i.id, i.tenant_id, t.email
             FROM tenant_invitations i
             INNER JOIN tenants t ON t.id = i.tenant_id
             WHERE i.token_hash = :token_hash
               AND i.used_at IS NULL
               AND i.expires_at > NOW()
               AND t.active = 1
             FOR UPDATE'
        );
        $invitationStatement->execute(['token_hash' => hash('sha256', $token)]);
        $invitation = $invitationStatement->fetch();
        if (!$invitation) {
            $connection->rollBack();
            respond(['error' => 'This invitation link is invalid, expired, or already used.'], 410);
        }

        $accountCheck = $connection->prepare('SELECT tenant_id FROM tenant_accounts WHERE tenant_id = :tenant_id LIMIT 1');
        $accountCheck->execute(['tenant_id' => $invitation['tenant_id']]);
        if ($accountCheck->fetch()) {
            $connection->rollBack();
            respond(['error' => 'A portal account already exists for this tenant.'], 409);
        }

        $createAccount = $connection->prepare(
            'INSERT INTO tenant_accounts (tenant_id, password_hash) VALUES (:tenant_id, :password_hash)'
        );
        $createAccount->execute([
            'tenant_id' => $invitation['tenant_id'],
            'password_hash' => password_hash($password, PASSWORD_DEFAULT),
        ]);
        $markUsed = $connection->prepare('UPDATE tenant_invitations SET used_at = NOW() WHERE id = :id');
        $markUsed->execute(['id' => $invitation['id']]);
        $connection->commit();
        respond(['success' => true, 'email' => $invitation['email']], 201);
    } catch (DatabaseConnectionException $exception) {
        error_log('Boarding House MySQL connection failed: ' . $exception->getPrevious()->getMessage());
        respond(['error' => 'Cannot connect to MySQL. Check config.php and make sure MySQL is running.'], 503);
    } catch (Throwable $exception) {
        if (isset($connection) && $connection->inTransaction()) {
            $connection->rollBack();
        }
        error_log('Boarding House invitation acceptance failed: ' . $exception->getMessage());
        respond(['error' => 'Unable to accept this invitation right now. Please try again.'], 500);
    }
}

if ($action === 'logout') {
    requireMethod('POST');
    requireAuthenticated();
    requireCsrfToken();
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $cookie = session_get_cookie_params();
        setcookie(
            session_name(),
            '',
            time() - 42000,
            $cookie['path'],
            $cookie['domain'],
            $cookie['secure'],
            $cookie['httponly']
        );
    }
    session_destroy();
    respond(['success' => true]);
}

requireAuthenticated();
if ($method === 'POST') {
    requireCsrfToken();
}

if ($action === 'profile_picture' && $method === 'GET') {
    try {
        $connection = database();
        if ($_SESSION['account_type'] === 'tenant') {
            $statement = $connection->prepare(
                'SELECT profile_picture_path, profile_picture_type
                 FROM tenant_accounts WHERE tenant_id = :id LIMIT 1'
            );
            $statement->execute(['id' => (int) $_SESSION['tenant_id']]);
        } else {
            $statement = $connection->prepare(
                'SELECT profile_picture_path, profile_picture_type
                 FROM users WHERE id = :id LIMIT 1'
            );
            $statement->execute(['id' => (int) $_SESSION['user_id']]);
        }
        sendProfilePicture($statement->fetch() ?: null);
    } catch (Throwable $exception) {
        error_log('Boarding House profile picture error: ' . $exception->getMessage());
        respond(['error' => 'The profile picture could not be opened.'], 500);
    }
}

if ($action === 'tenant_profile_picture' && $method === 'GET') {
    requireManager();
    $tenantId = filter_var($_GET['tenant_id'] ?? null, FILTER_VALIDATE_INT);
    if (!is_int($tenantId) || $tenantId < 1) {
        respond(['error' => 'A valid tenant ID is required.'], 400);
    }

    try {
        $statement = database()->prepare(
            'SELECT ta.profile_picture_path, ta.profile_picture_type
             FROM tenants t
             INNER JOIN tenant_accounts ta ON ta.tenant_id = t.id
             WHERE t.id = :tenant_id AND t.active = 1
             LIMIT 1'
        );
        $statement->execute(['tenant_id' => $tenantId]);
        sendProfilePicture($statement->fetch() ?: null);
    } catch (Throwable $exception) {
        error_log('Boarding House tenant profile picture error: ' . $exception->getMessage());
        respond(['error' => 'The tenant profile picture could not be opened.'], 500);
    }
}

if (in_array($action, ['update_profile_picture', 'remove_profile_picture'], true)) {
    requireMethod('POST');
    try {
        $connection = database();
        $isTenant = $_SESSION['account_type'] === 'tenant';
        $id = $isTenant ? (int) $_SESSION['tenant_id'] : (int) $_SESSION['user_id'];
        $table = $isTenant ? 'tenant_accounts' : 'users';
        $idColumn = $isTenant ? 'tenant_id' : 'id';
        $current = $connection->prepare(
            "SELECT profile_picture_path FROM {$table} WHERE {$idColumn} = :id LIMIT 1"
        );
        $current->execute(['id' => $id]);
        $oldPath = $current->fetchColumn();
        if ($oldPath === false) {
            respond(['error' => 'Your profile could not be found.'], 404);
        }

        if ($action === 'remove_profile_picture') {
            $update = $connection->prepare(
                "UPDATE {$table} SET profile_picture_path = NULL, profile_picture_type = NULL
                 WHERE {$idColumn} = :id"
            );
            $update->execute(['id' => $id]);
            unset($_SESSION['has_profile_picture']);
            if (
                is_string($oldPath)
                && preg_match('~\Auploads/profile_pictures/profile_[0-9]+_[a-f0-9]{24}\.(jpg|png|webp)\z~D', $oldPath) === 1
            ) {
                $oldFile = __DIR__ . DIRECTORY_SEPARATOR . str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $oldPath);
                if (is_file($oldFile) && !unlink($oldFile)) {
                    error_log('Boarding House could not remove old profile picture file.');
                }
            }
            respond(['success' => true, 'has_profile_picture' => false]);
        }

        if (!isset($_FILES['profile_picture']) || $_FILES['profile_picture']['error'] !== UPLOAD_ERR_OK) {
            respond(['error' => 'Choose a profile picture to upload.'], 400);
        }
        $file = $_FILES['profile_picture'];
        if ((int) $file['size'] <= 0 || (int) $file['size'] > 2 * 1024 * 1024) {
            respond(['error' => 'Profile pictures must be 2 MB or smaller.'], 400);
        }
        $finfo = new finfo(FILEINFO_MIME_TYPE);
        $mimeType = $finfo->file((string) $file['tmp_name']);
        $allowedTypes = [
            'image/jpeg' => 'jpg',
            'image/png' => 'png',
            'image/webp' => 'webp',
        ];
        $imageInfo = @getimagesize((string) $file['tmp_name']);
        if (!isset($allowedTypes[$mimeType]) || $imageInfo === false || $imageInfo['mime'] !== $mimeType) {
            respond(['error' => 'Upload a valid JPG, PNG, or WebP image.'], 400);
        }
        if ($imageInfo[0] > 6000 || $imageInfo[1] > 6000) {
            respond(['error' => 'The image dimensions must be 6000 by 6000 pixels or smaller.'], 400);
        }

        $uploadDirectory = __DIR__ . DIRECTORY_SEPARATOR . 'uploads' . DIRECTORY_SEPARATOR . 'profile_pictures';
        if (!is_dir($uploadDirectory) && !mkdir($uploadDirectory, 0755, true) && !is_dir($uploadDirectory)) {
            respond(['error' => 'The profile picture folder could not be created.'], 500);
        }
        $savedName = 'profile_' . $id . '_' . bin2hex(random_bytes(12)) . '.' . $allowedTypes[$mimeType];
        $destination = $uploadDirectory . DIRECTORY_SEPARATOR . $savedName;
        if (!move_uploaded_file((string) $file['tmp_name'], $destination)) {
            respond(['error' => 'The profile picture could not be saved.'], 500);
        }
        $relativePath = 'uploads/profile_pictures/' . $savedName;
        $update = $connection->prepare(
            "UPDATE {$table}
             SET profile_picture_path = :path, profile_picture_type = :type
             WHERE {$idColumn} = :id"
        );
        $update->execute(['path' => $relativePath, 'type' => $mimeType, 'id' => $id]);
        $_SESSION['has_profile_picture'] = true;
        if (
            is_string($oldPath)
            && preg_match('~\Auploads/profile_pictures/profile_[0-9]+_[a-f0-9]{24}\.(jpg|png|webp)\z~D', $oldPath) === 1
        ) {
            $oldFile = __DIR__ . DIRECTORY_SEPARATOR . str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $oldPath);
            if (is_file($oldFile) && !unlink($oldFile)) {
                error_log('Boarding House could not remove replaced profile picture file.');
            }
        }
        respond(['success' => true, 'has_profile_picture' => true]);
    } catch (Throwable $exception) {
        error_log('Boarding House profile picture update failed: ' . $exception->getMessage());
        respond(['error' => 'The profile picture could not be updated. Please try again.'], 500);
    }
}

if (in_array($action, ['update_profile', 'update_preferences'], true)) {
    requireMethod('POST');
    $body = requestBody();
    $isTenant = $_SESSION['account_type'] === 'tenant';
    $id = $isTenant ? (int) $_SESSION['tenant_id'] : (int) $_SESSION['user_id'];
    $table = $isTenant ? 'tenant_accounts' : 'users';
    $idColumn = $isTenant ? 'tenant_id' : 'id';
    try {
        $connection = database();
        if ($action === 'update_preferences') {
            $city = trim((string) ($body['preferred_city'] ?? ''));
            $timezone = trim((string) ($body['timezone'] ?? ''));
            $dateTimeFormat = (string) ($body['date_time_format'] ?? '');
            $allowedDateFormats = ['dd/MM/yyyy HH:mm', 'MM/dd/yyyy hh:mm a', 'yyyy-MM-dd HH:mm'];
            $timezoneIds = DateTimeZone::listIdentifiers(DateTimeZone::ALL);
            $timezoneIds[] = 'UTC';
            if (
                strlen($city) > 120
                || !in_array($timezone, $timezoneIds, true)
                || !in_array($dateTimeFormat, $allowedDateFormats, true)
            ) {
                respond(['error' => 'Choose a valid city, time zone, and date/time format.'], 400);
            }
            $update = $connection->prepare(
                "UPDATE {$table}
                 SET preferred_city = :city, timezone = :timezone, date_time_format = :date_time_format
                 WHERE {$idColumn} = :id"
            );
            $update->execute([
                'city' => $city,
                'timezone' => $timezone,
                'date_time_format' => $dateTimeFormat,
                'id' => $id,
            ]);
            $_SESSION['preferred_city'] = $city;
            $_SESSION['timezone'] = $timezone;
            $_SESSION['date_time_format'] = $dateTimeFormat;
            respond([
                'preferred_city' => $city,
                'timezone' => $timezone,
                'date_time_format' => $dateTimeFormat,
            ]);
        }

        $name = trim((string) ($body['name'] ?? ''));
        $email = strtolower(trim((string) ($body['email'] ?? '')));
        $currentPassword = (string) ($body['current_password'] ?? '');
        if ($name === '' || strlen($name) > 120 || !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 190) {
            respond(['error' => 'Enter a valid first name, surname, and email address.'], 400);
        }

        if ($isTenant) {
            $accountStatement = $connection->prepare(
                'SELECT t.name, t.email, ta.password_hash
                 FROM tenants t
                 INNER JOIN tenant_accounts ta ON ta.tenant_id = t.id
                 WHERE t.id = :id AND t.active = 1 LIMIT 1'
            );
        } else {
            $accountStatement = $connection->prepare(
                'SELECT name, email, password_hash FROM users WHERE id = :id LIMIT 1'
            );
        }
        $accountStatement->execute(['id' => $id]);
        $account = $accountStatement->fetch();
        if (!$account) {
            respond(['error' => 'Your account could not be found.'], 404);
        }
        if ($email !== $account['email'] && ($currentPassword === '' || !password_verify($currentPassword, $account['password_hash']))) {
            respond(['error' => 'Enter your current password to change your email address.'], 403);
        }
        if ($email !== $account['email']) {
            $managerDuplicate = $connection->prepare(
                'SELECT id FROM users WHERE email = :email' . ($isTenant ? '' : ' AND id <> :id') . ' LIMIT 1'
            );
            $managerParams = ['email' => $email];
            if (!$isTenant) {
                $managerParams['id'] = $id;
            }
            $managerDuplicate->execute($managerParams);
            $tenantDuplicate = $connection->prepare(
                'SELECT id FROM tenants WHERE email = :email' . ($isTenant ? ' AND id <> :id' : '') . ' LIMIT 1'
            );
            $tenantParams = ['email' => $email];
            if ($isTenant) {
                $tenantParams['id'] = $id;
            }
            $tenantDuplicate->execute($tenantParams);
            if ($managerDuplicate->fetch() || $tenantDuplicate->fetch()) {
                respond(['error' => 'That email address is already in use.'], 409);
            }
        }

        if ($isTenant) {
            $update = $connection->prepare('UPDATE tenants SET name = :name, email = :email WHERE id = :id');
        } else {
            $update = $connection->prepare('UPDATE users SET name = :name, email = :email WHERE id = :id');
        }
        $update->execute(['name' => $name, 'email' => $email, 'id' => $id]);
        $_SESSION['user_name'] = $name;
        $_SESSION['user_email'] = $email;
        respond(['name' => $name, 'email' => $email]);
    } catch (Throwable $exception) {
        error_log('Boarding House account settings update failed: ' . $exception->getMessage());
        respond(['error' => 'Your account settings could not be saved. Please try again.'], 500);
    }
}

if ($action === 'payment_attachment' && $method === 'GET') {
    requireAuthenticated();
    $paymentId = (int) ($_GET['payment_id'] ?? 0);
    if ($paymentId <= 0) {
        respond(['error' => 'A valid payment record is required.'], 400);
    }
    try {
        $connection = database();
        if ($_SESSION['account_type'] === 'tenant') {
            $statement = $connection->prepare(
                'SELECT attachment_name, attachment_path, attachment_type
                 FROM payments
                 WHERE id = :id AND tenant_id = :tenant_id
                   AND attachment_path IS NOT NULL
                 LIMIT 1'
            );
            $statement->execute(['id' => $paymentId, 'tenant_id' => (int) $_SESSION['tenant_id']]);
        } else {
            $statement = $connection->prepare(
                'SELECT attachment_name, attachment_path, attachment_type
                 FROM payments
                 WHERE id = :id AND attachment_path IS NOT NULL
                 LIMIT 1'
            );
            $statement->execute(['id' => $paymentId]);
        }
        $attachment = $statement->fetch();
        if (!$attachment) {
            respond(['error' => 'The payment document could not be found.'], 404);
        }
        $relativePath = str_replace(['/', '\\'], DIRECTORY_SEPARATOR, (string) $attachment['attachment_path']);
        $allowedPrefix = 'uploads' . DIRECTORY_SEPARATOR . 'payment_receipts' . DIRECTORY_SEPARATOR;
        if (!str_starts_with($relativePath, $allowedPrefix)) {
            respond(['error' => 'The payment document path is invalid.'], 404);
        }
        $filePath = __DIR__ . DIRECTORY_SEPARATOR . $relativePath;
        if (!is_file($filePath)) {
            respond(['error' => 'The payment document could not be found.'], 404);
        }
        header('Content-Type: ' . (string) $attachment['attachment_type']);
        header('Content-Length: ' . (string) filesize($filePath));
        header('Content-Disposition: inline; filename="' . str_replace('"', '', (string) $attachment['attachment_name']) . '"');
        readfile($filePath);
        exit;
    } catch (Throwable $exception) {
        error_log('Boarding House payment attachment error: ' . $exception->getMessage());
        respond(['error' => 'The payment document could not be opened.'], 500);
    }
}

if (in_array($action, ['tenant_portal', 'tenant_maintenance', 'tenant_submit_payment', 'tenant_change_password'], true)) {
    requireTenant();
    try {
        $connection = database();
        $tenantId = (int) $_SESSION['tenant_id'];
        $activeTenantCheck = $connection->prepare(
            'SELECT id FROM tenants WHERE id = :tenant_id AND active = 1 LIMIT 1'
        );
        $activeTenantCheck->execute(['tenant_id' => $tenantId]);
        if (!$activeTenantCheck->fetchColumn()) {
            respond(['error' => 'Your tenant account is no longer active. Contact your house manager.'], 403);
        }

        if ($action === 'tenant_portal') {
            requireMethod('GET');
            $tenantStatement = $connection->prepare(
                "SELECT t.id, t.name, t.email, t.monthly_rent,
                        DATE_FORMAT(t.lease_start, '%b %d, %Y') AS lease_start,
                        COALESCE(r.room_number, 'Unassigned') AS room_number,
                        COALESCE(r.room_type, '—') AS room_type,
                        r.capacity
                 FROM tenants t
                 LEFT JOIN rooms r ON r.id = t.room_id
                 WHERE t.id = :tenant_id AND t.active = 1
                 LIMIT 1"
            );
            $tenantStatement->execute(['tenant_id' => $tenantId]);
            $tenant = $tenantStatement->fetch();
            if (!$tenant) {
                respond(['error' => 'Your tenant account is no longer active. Contact your house manager.'], 403);
            }
            $preferencesStatement = $connection->prepare(
                'SELECT preferred_city, timezone, date_time_format
                 FROM tenant_accounts WHERE tenant_id = :tenant_id LIMIT 1'
            );
            $preferencesStatement->execute(['tenant_id' => $tenantId]);
            $preferences = $preferencesStatement->fetch() ?: [
                'preferred_city' => '',
                'timezone' => 'Asia/Manila',
                'date_time_format' => 'dd/MM/yyyy HH:mm',
            ];

            $paymentsStatement = $connection->prepare(
                "SELECT id, DATE_FORMAT(due_date, '%b %d, %Y') AS due_date,
                        amount,
                        payment_method, reference_number, payment_note,
                        attachment_name, attachment_path, attachment_type, attachment_size,
                        DATE_FORMAT(submitted_at, '%b %d, %Y %h:%i %p') AS submitted,
                        CASE
                            WHEN status = 'paid' THEN 'Paid'
                            WHEN due_date < CURRENT_DATE() THEN 'Overdue'
                            ELSE 'Due soon'
                        END AS status,
                        DATE_FORMAT(paid_at, '%b %d, %Y') AS paid_at
                 FROM payments
                 WHERE tenant_id = :tenant_id
                 ORDER BY due_date DESC, id DESC
                 LIMIT 24"
            );
            $paymentsStatement->execute(['tenant_id' => $tenantId]);
            $nextPaymentStatement = $connection->prepare(
                "SELECT DATE_FORMAT(due_date, '%b %d, %Y') AS due_date, amount
                 FROM payments
                 WHERE tenant_id = :tenant_id AND status <> 'paid' AND due_date >= CURRENT_DATE()
                 ORDER BY due_date ASC, id ASC
                 LIMIT 1"
            );
            $nextPaymentStatement->execute(['tenant_id' => $tenantId]);
            $paymentSettings = $connection->query(
                'SELECT gcash_name, gcash_number, paypal_name, paypal_email,
                        maya_name, maya_number, bank_name, bank_account_name,
                        bank_account_number, cash_instructions
                 FROM property_settings WHERE id = 1'
            )->fetch() ?: [
                'gcash_name' => '',
                'gcash_number' => '',
                'paypal_name' => '',
                'paypal_email' => '',
                'maya_name' => '',
                'maya_number' => '',
                'bank_name' => '',
                'bank_account_name' => '',
                'bank_account_number' => '',
                'cash_instructions' => '',
            ];
            $maintenanceStatement = $connection->prepare(
                "SELECT id, title, location, description,
                        DATE_FORMAT(reported_at, '%b %d, %Y') AS reported,
                        priority, status
                 FROM maintenance_requests
                 WHERE tenant_id = :tenant_id
                   AND status <> 'completed'
                 ORDER BY reported_at DESC, id DESC
                 LIMIT 50"
            );
            $maintenanceStatement->execute(['tenant_id' => $tenantId]);
            $completedMaintenanceStatement = $connection->prepare(
                "SELECT id, title, location, description,
                        DATE_FORMAT(reported_at, '%b %d, %Y') AS reported,
                        priority, status
                 FROM maintenance_requests
                 WHERE tenant_id = :tenant_id
                   AND status = 'completed'
                 ORDER BY reported_at DESC, id DESC
                 LIMIT 50"
            );
            $completedMaintenanceStatement->execute(['tenant_id' => $tenantId]);
            respond([
                'tenant' => $tenant,
                'preferences' => $preferences,
                'payments' => $paymentsStatement->fetchAll(),
                'next_payment' => $nextPaymentStatement->fetch() ?: null,
                'requests' => $maintenanceStatement->fetchAll(),
                'completed_requests' => $completedMaintenanceStatement->fetchAll(),
                'payment_settings' => $paymentSettings,
            ]);
        }

        if ($action === 'tenant_submit_payment') {
            requireMethod('POST');
            $body = $_POST;
            $paymentId = (int) ($body['payment_id'] ?? 0);
            $method = (string) ($body['payment_method'] ?? '');
            $reference = trim((string) ($body['reference_number'] ?? ''));
            $note = trim((string) ($body['payment_note'] ?? ''));
            if ($paymentId <= 0 || !in_array($method, ['cash', 'gcash', 'bank', 'paypal', 'maya'], true)) {
                respond(['error' => 'Select a valid payment record and payment method.'], 400);
            }
            if (strlen($reference) > 120 || strlen($note) > 500) {
                respond(['error' => 'Reference or payment details are too long.'], 400);
            }
            $paymentStatement = $connection->prepare(
                "SELECT id FROM payments
                 WHERE id = :id AND tenant_id = :tenant_id AND status <> 'paid'
                 LIMIT 1"
            );
            $paymentStatement->execute(['id' => $paymentId, 'tenant_id' => $tenantId]);
            if (!$paymentStatement->fetch()) {
                respond(['error' => 'This payment is already paid or could not be found.'], 404);
            }

            $attachmentName = null;
            $attachmentPath = null;
            $attachmentType = null;
            $attachmentSize = null;
            if (isset($_FILES['payment_document']) && $_FILES['payment_document']['error'] !== UPLOAD_ERR_NO_FILE) {
                $file = $_FILES['payment_document'];
                if ($file['error'] !== UPLOAD_ERR_OK) {
                    respond(['error' => 'The payment document could not be uploaded.'], 400);
                }
                if ((int) $file['size'] > 5 * 1024 * 1024) {
                    respond(['error' => 'The payment document must be 5 MB or smaller.'], 400);
                }
                $extension = strtolower(pathinfo((string) $file['name'], PATHINFO_EXTENSION));
                $allowedTypes = [
                    'pdf' => 'application/pdf',
                    'jpg' => 'image/jpeg',
                    'jpeg' => 'image/jpeg',
                    'png' => 'image/png',
                ];
                if (!isset($allowedTypes[$extension])) {
                    respond(['error' => 'Upload a PDF, JPG, JPEG, or PNG document.'], 400);
                }
                $finfo = new finfo(FILEINFO_MIME_TYPE);
                $mimeType = $finfo->file((string) $file['tmp_name']);
                if (!in_array($mimeType, array_values(array_unique($allowedTypes)), true)) {
                    respond(['error' => 'The uploaded document type is not supported.'], 400);
                }
                $uploadDirectory = __DIR__ . DIRECTORY_SEPARATOR . 'uploads' . DIRECTORY_SEPARATOR . 'payment_receipts';
                if (!is_dir($uploadDirectory) && !mkdir($uploadDirectory, 0755, true) && !is_dir($uploadDirectory)) {
                    respond(['error' => 'The upload folder could not be created.'], 500);
                }
                $savedName = 'payment_' . $paymentId . '_' . bin2hex(random_bytes(8)) . '.' . $extension;
                $destination = $uploadDirectory . DIRECTORY_SEPARATOR . $savedName;
                if (!move_uploaded_file((string) $file['tmp_name'], $destination)) {
                    respond(['error' => 'The payment document could not be saved.'], 500);
                }
                $attachmentName = basename((string) $file['name']);
                $attachmentPath = 'uploads/payment_receipts/' . $savedName;
                $attachmentType = (string) $mimeType;
                $attachmentSize = (int) $file['size'];
            }

            $update = $connection->prepare(
                "UPDATE payments
                 SET payment_method = :payment_method,
                     reference_number = :reference_number,
                     payment_note = :payment_note,
                     submitted_at = NOW()
                     " . ($attachmentPath !== null ? ", attachment_name = :attachment_name,
                     attachment_path = :attachment_path,
                     attachment_type = :attachment_type,
                     attachment_size = :attachment_size" : "") . "
                 WHERE id = :id"
            );
            $parameters = [
                'payment_method' => $method,
                'reference_number' => $reference !== '' ? $reference : null,
                'payment_note' => $note !== '' ? $note : null,
                'id' => $paymentId,
            ];
            if ($attachmentPath !== null) {
                $parameters['attachment_name'] = $attachmentName;
                $parameters['attachment_path'] = $attachmentPath;
                $parameters['attachment_type'] = $attachmentType;
                $parameters['attachment_size'] = $attachmentSize;
            }
            $update->execute($parameters);
            respond(['success' => true], 200);
        }

        if ($action === 'tenant_maintenance') {
            requireMethod('POST');
            $body = requestBody();
            $title = trim((string) ($body['title'] ?? ''));
            $location = trim((string) ($body['location'] ?? ''));
            $description = trim((string) ($body['description'] ?? ''));
            $priority = (string) ($body['priority'] ?? 'medium');
            if ($title === '' || strlen($title) > 160 || $location === '' || strlen($location) > 120) {
                respond(['error' => 'Enter a request title and location.'], 400);
            }
            if ($description === '' || strlen($description) > 5000) {
                respond(['error' => 'Describe the issue in 1 to 5,000 characters.'], 400);
            }
            if (!in_array($priority, ['low', 'medium', 'high'], true)) {
                respond(['error' => 'Choose a valid priority.'], 400);
            }
            $insert = $connection->prepare(
                'INSERT INTO maintenance_requests (tenant_id, title, location, description, priority)
                 VALUES (:tenant_id, :title, :location, :description, :priority)'
            );
            $insert->execute([
                'tenant_id' => $tenantId,
                'title' => $title,
                'location' => $location,
                'description' => $description,
                'priority' => $priority,
            ]);
            respond(['success' => true], 201);
        }

        if ($action === 'tenant_change_password') {
            requireMethod('POST');
            $body = requestBody();
            $currentPassword = (string) ($body['current_password'] ?? '');
            $newPassword = (string) ($body['new_password'] ?? '');
            if ($currentPassword === '' || strlen($newPassword) < 12 || strlen($newPassword) > 200) {
                respond(['error' => 'Enter your current password and a new password from 12 to 200 characters.'], 400);
            }
            $accountStatement = $connection->prepare(
                'SELECT password_hash FROM tenant_accounts WHERE tenant_id = :tenant_id LIMIT 1'
            );
            $accountStatement->execute(['tenant_id' => $tenantId]);
            $account = $accountStatement->fetch();
            if (!$account || !password_verify($currentPassword, $account['password_hash'])) {
                respond(['error' => 'Your current password is incorrect.'], 403);
            }
            if (password_verify($newPassword, $account['password_hash'])) {
                respond(['error' => 'Choose a password different from your current password.'], 400);
            }
            $update = $connection->prepare(
                'UPDATE tenant_accounts SET password_hash = :password_hash WHERE tenant_id = :tenant_id'
            );
            $update->execute([
                'password_hash' => password_hash($newPassword, PASSWORD_DEFAULT),
                'tenant_id' => $tenantId,
            ]);
            session_regenerate_id(true);
            $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
            respond(['csrf_token' => $_SESSION['csrf_token']]);
        }
    } catch (DatabaseConnectionException $exception) {
        error_log('Boarding House MySQL connection failed: ' . $exception->getPrevious()->getMessage());
        respond(['error' => 'Cannot connect to MySQL. Check config.php and make sure MySQL is running.'], 503);
    } catch (Throwable $exception) {
        error_log('Boarding House tenant portal error: ' . $exception->getMessage());
        respond(['error' => 'The request could not be completed. Please try again.'], 500);
    }
}

requireManager();

try {
    $connection = database();

    if ($action === 'update_email') {
        requireMethod('POST');
        $body = requestBody();
        $currentPassword = (string) ($body['current_password'] ?? '');
        $newEmail = strtolower(trim((string) ($body['new_email'] ?? '')));
        if (!filter_var($newEmail, FILTER_VALIDATE_EMAIL) || $currentPassword === '') {
            respond(['error' => 'Enter a valid new email and your current password.'], 400);
        }

        $userStatement = $connection->prepare('SELECT password_hash FROM users WHERE id = :id LIMIT 1');
        $userStatement->execute(['id' => $_SESSION['user_id']]);
        $user = $userStatement->fetch();
        if (!$user || !password_verify($currentPassword, $user['password_hash'])) {
            respond(['error' => 'Your current password is incorrect.'], 403);
        }

        $emailStatement = $connection->prepare('SELECT id FROM users WHERE email = :email AND id <> :id LIMIT 1');
        $emailStatement->execute(['email' => $newEmail, 'id' => $_SESSION['user_id']]);
        if ($emailStatement->fetch()) {
            respond(['error' => 'That email address is already in use.'], 409);
        }

        $updateStatement = $connection->prepare('UPDATE users SET email = :email WHERE id = :id');
        $updateStatement->execute(['email' => $newEmail, 'id' => $_SESSION['user_id']]);
        $_SESSION['user_email'] = $newEmail;
        respond(['email' => $newEmail]);
    }

    if ($action === 'change_password') {
        requireMethod('POST');
        $body = requestBody();
        $currentPassword = (string) ($body['current_password'] ?? '');
        $newPassword = (string) ($body['new_password'] ?? '');
        if ($currentPassword === '' || strlen($newPassword) < 12 || strlen($newPassword) > 200) {
            respond(['error' => 'Enter your current password and a new password from 12 to 200 characters.'], 400);
        }

        $userStatement = $connection->prepare('SELECT password_hash FROM users WHERE id = :id LIMIT 1');
        $userStatement->execute(['id' => $_SESSION['user_id']]);
        $user = $userStatement->fetch();
        if (!$user || !password_verify($currentPassword, $user['password_hash'])) {
            respond(['error' => 'Your current password is incorrect.'], 403);
        }
        if (password_verify($newPassword, $user['password_hash'])) {
            respond(['error' => 'Choose a password different from your current password.'], 400);
        }

        $updateStatement = $connection->prepare('UPDATE users SET password_hash = :password_hash WHERE id = :id');
        $updateStatement->execute([
            'password_hash' => password_hash($newPassword, PASSWORD_DEFAULT),
            'id' => $_SESSION['user_id'],
        ]);
        session_regenerate_id(true);
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
        respond(['csrf_token' => $_SESSION['csrf_token']]);
    }

    if ($action === 'dashboard') {
        requireMethod('GET');
        $tenantCount = (int) $connection->query('SELECT COUNT(*) FROM tenants WHERE active = 1')->fetchColumn();
        $monthlyRevenue = (float) $connection->query('SELECT COALESCE(SUM(monthly_rent), 0) FROM tenants WHERE active = 1')->fetchColumn();
        $roomCounts = $connection->query(
            "SELECT COUNT(*) AS total,
                    SUM(status = 'occupied') AS occupied,
                    SUM(status = 'available') AS available
             FROM rooms"
        )->fetch();
        $payments = $connection->query(
            "SELECT COUNT(*) AS due_count, COALESCE(SUM(amount), 0) AS outstanding
             FROM payments
             WHERE status IN ('pending', 'overdue')
               AND due_date <= DATE_ADD(CURRENT_DATE(), INTERVAL 7 DAY)"
        )->fetch();
        $maintenanceCount = (int) $connection->query(
            "SELECT COUNT(*) FROM maintenance_requests WHERE status <> 'completed'"
        )->fetchColumn();

        $totalRooms = (int) ($roomCounts['total'] ?? 0);
        $occupiedRooms = (int) ($roomCounts['occupied'] ?? 0);
        $availableRooms = (int) ($roomCounts['available'] ?? 0);
        respond([
            'monthly_revenue' => $monthlyRevenue,
            'tenant_count' => $tenantCount,
            'total_rooms' => $totalRooms,
            'occupied_rooms' => $occupiedRooms,
            'available_rooms' => $availableRooms,
            'occupancy_rate' => $totalRooms > 0 ? (int) round($occupiedRooms * 100 / $totalRooms) : 0,
            'payments_due_count' => (int) $payments['due_count'],
            'outstanding_amount' => (float) $payments['outstanding'],
            'maintenance_count' => $maintenanceCount,
            'recent_payments' => getPaymentRows($connection, 5),
        ]);
    }

    if ($action === 'tenants' && $method === 'GET') {
        $statement = $connection->query(
            "SELECT t.id, t.name, t.email, t.monthly_rent AS rent,
                    (ta.tenant_id IS NOT NULL) AS has_portal_account,
                    (ta.profile_picture_path IS NOT NULL AND ta.profile_picture_path <> '') AS has_profile_picture,
                    COALESCE(r.room_number, 'Unassigned') AS room,
                    COALESCE((
                        SELECT DATE_FORMAT(p.due_date, '%b %d, %Y')
                        FROM payments p
                        WHERE p.tenant_id = t.id
                        ORDER BY p.due_date DESC, p.id DESC
                        LIMIT 1
                    ), '—') AS due,
                    COALESCE((
                        SELECT CASE
                            WHEN p.status = 'paid' THEN 'Paid'
                            WHEN p.due_date < CURRENT_DATE() THEN 'Overdue'
                            ELSE 'Due soon'
                        END
                        FROM payments p
                        WHERE p.tenant_id = t.id
                        ORDER BY p.due_date DESC, p.id DESC
                        LIMIT 1
                    ), 'No payment') AS status
             FROM tenants t
             LEFT JOIN rooms r ON r.id = t.room_id
             LEFT JOIN tenant_accounts ta ON ta.tenant_id = t.id
             WHERE t.active = 1
             ORDER BY t.name"
        );
        respond(['tenants' => $statement->fetchAll()]);
    }

    if ($action === 'tenants' && $method === 'POST') {
        $body = requestBody();
        $name = trim((string) ($body['name'] ?? ''));
        $email = strtolower(trim((string) ($body['email'] ?? '')));
        $rent = $body['monthly_rent'] ?? null;
        $roomValue = $body['room_id'] ?? null;

        if ($name === '' || strlen($name) > 120 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            respond(['error' => 'Enter a tenant name and a valid email address.'], 400);
        }
        if (!is_numeric($rent) || (float) $rent < 0 || (float) $rent > 99999999) {
            respond(['error' => 'Enter a valid monthly rent.'], 400);
        }

        $roomId = null;
        if ($roomValue !== null && $roomValue !== '') {
            $roomId = filter_var($roomValue, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
            if ($roomId === false) {
                respond(['error' => 'Select a valid room.'], 400);
            }
        }

        $connection->beginTransaction();
        try {
            $roomNumber = 'Unassigned';
            if ($roomId !== null) {
                $roomStatement = $connection->prepare("SELECT room_number FROM rooms WHERE id = :id AND status = 'available' FOR UPDATE");
                $roomStatement->execute(['id' => $roomId]);
                $roomNumber = $roomStatement->fetchColumn();
                if ($roomNumber === false) {
                    $connection->rollBack();
                    respond(['error' => 'That room is no longer available. Refresh and choose another room.'], 409);
                }
            }

            $tenantStatement = $connection->prepare(
                'INSERT INTO tenants (name, email, room_id, monthly_rent, lease_start) VALUES (:name, :email, :room_id, :rent, CURRENT_DATE())'
            );
            $tenantStatement->execute([
                'name' => $name,
                'email' => $email,
                'room_id' => $roomId,
                'rent' => $rent,
            ]);
            $tenantId = (int) $connection->lastInsertId();

            if ($roomId !== null) {
                $updateRoom = $connection->prepare("UPDATE rooms SET status = 'occupied' WHERE id = :id");
                $updateRoom->execute(['id' => $roomId]);
            }

            $paymentStatement = $connection->prepare(
                "INSERT INTO payments (tenant_id, due_date, amount, status)
                 VALUES (:tenant_id, :due_date, :amount, 'pending')"
            );
            $paymentStatement->execute([
                'tenant_id' => $tenantId,
                'due_date' => (new DateTimeImmutable('first day of next month'))->format('Y-m-d'),
                'amount' => $rent,
            ]);
            $connection->commit();

            respond([
                'tenant' => [
                    'id' => $tenantId,
                    'name' => $name,
                    'email' => $email,
                    'room' => $roomNumber,
                    'rent' => (float) $rent,
                ],
            ], 201);
        } catch (Throwable $exception) {
            if ($connection->inTransaction()) {
                $connection->rollBack();
            }
            throw $exception;
        }
    }

    if ($action === 'tenant_invitation' && $method === 'POST') {
        $body = requestBody();
        $tenantId = filter_var($body['tenant_id'] ?? null, FILTER_VALIDATE_INT, [
            'options' => ['min_range' => 1],
        ]);
        if ($tenantId === false) {
            respond(['error' => 'Select a valid tenant.'], 400);
        }
        $tenantCheck = $connection->prepare(
            'SELECT t.id FROM tenants t
             LEFT JOIN tenant_accounts ta ON ta.tenant_id = t.id
             WHERE t.id = :tenant_id AND t.active = 1 AND ta.tenant_id IS NULL
             LIMIT 1'
        );
        $tenantCheck->execute(['tenant_id' => $tenantId]);
        if (!$tenantCheck->fetch()) {
            respond(['error' => 'This tenant is inactive or already has a portal account.'], 409);
        }

        $token = bin2hex(random_bytes(32));
        $connection->beginTransaction();
        $invalidate = $connection->prepare(
            'UPDATE tenant_invitations SET used_at = NOW()
             WHERE tenant_id = :tenant_id AND used_at IS NULL'
        );
        $invalidate->execute(['tenant_id' => $tenantId]);
        $createInvitation = $connection->prepare(
            'INSERT INTO tenant_invitations (tenant_id, token_hash, expires_at)
             VALUES (:tenant_id, :token_hash, DATE_ADD(NOW(), INTERVAL 48 HOUR))'
        );
        $createInvitation->execute([
            'tenant_id' => $tenantId,
            'token_hash' => hash('sha256', $token),
        ]);
        $connection->commit();
        respond([
            'token' => $token,
            'expires_at' => date(DATE_ATOM, time() + 48 * 60 * 60),
        ], 201);
    }

    if ($action === 'archive_tenant' && $method === 'POST') {
        $body = requestBody();
        $tenantId = filter_var($body['tenant_id'] ?? null, FILTER_VALIDATE_INT, [
            'options' => ['min_range' => 1],
        ]);
        if ($tenantId === false) {
            respond(['error' => 'Select a valid tenant.'], 400);
        }

        $connection->beginTransaction();
        try {
            $tenantCheck = $connection->prepare(
                'SELECT room_id FROM tenants WHERE id = :tenant_id AND active = 1 FOR UPDATE'
            );
            $tenantCheck->execute(['tenant_id' => $tenantId]);
            $tenant = $tenantCheck->fetch();
            if (!$tenant) {
                $connection->rollBack();
                respond(['error' => 'This tenant is no longer active. Refresh the tenant list and try again.'], 404);
            }

            $archive = $connection->prepare('UPDATE tenants SET active = 0 WHERE id = :tenant_id');
            $archive->execute(['tenant_id' => $tenantId]);
            $invalidateInvitations = $connection->prepare(
                'UPDATE tenant_invitations SET used_at = NOW()
                 WHERE tenant_id = :tenant_id AND used_at IS NULL'
            );
            $invalidateInvitations->execute(['tenant_id' => $tenantId]);

            if ($tenant['room_id'] !== null) {
                $releaseRoom = $connection->prepare(
                    "UPDATE rooms
                     SET status = 'available'
                     WHERE id = :room_id
                       AND status = 'occupied'
                       AND NOT EXISTS (
                           SELECT 1 FROM tenants t
                           WHERE t.room_id = rooms.id AND t.active = 1
                       )"
                );
                $releaseRoom->execute(['room_id' => $tenant['room_id']]);
            }

            $connection->commit();
            respond(['success' => true]);
        } catch (Throwable $exception) {
            if ($connection->inTransaction()) {
                $connection->rollBack();
            }
            throw $exception;
        }
    }

    if ($action === 'rooms' && $method === 'GET') {
        $statement = $connection->query(
            "SELECT r.id, r.room_number, r.room_type, r.capacity, r.monthly_rent, r.status,
                    COALESCE(GROUP_CONCAT(t.name ORDER BY t.name SEPARATOR ', '), '—') AS residents
             FROM rooms r
             LEFT JOIN tenants t ON t.room_id = r.id AND t.active = 1
             GROUP BY r.id
             ORDER BY CAST(r.room_number AS UNSIGNED), r.room_number"
        );
        respond(['rooms' => $statement->fetchAll()]);
    }

    if ($action === 'rooms' && $method === 'POST') {
        requireMethod('POST');
        $body = requestBody();
        $roomNumber = trim((string) ($body['room_number'] ?? ''));
        $roomType = trim((string) ($body['room_type'] ?? ''));
        $capacity = filter_var($body['capacity'] ?? null, FILTER_VALIDATE_INT, [
            'options' => ['min_range' => 1, 'max_range' => 50],
        ]);
        $rent = $body['monthly_rent'] ?? null;

        if (preg_match('/^[A-Za-z0-9][A-Za-z0-9 -]{0,19}$/D', $roomNumber) !== 1) {
            respond(['error' => 'Room number must be 1–20 letters, numbers, spaces, or hyphens.'], 400);
        }
        if ($roomType === '' || strlen($roomType) > 40) {
            respond(['error' => 'Enter a valid room type.'], 400);
        }
        if ($capacity === false) {
            respond(['error' => 'Capacity must be between 1 and 50 people.'], 400);
        }
        if (!is_numeric($rent) || (float) $rent < 0 || (float) $rent > 99999999) {
            respond(['error' => 'Enter a valid monthly rent.'], 400);
        }

        $duplicateCheck = $connection->prepare('SELECT id FROM rooms WHERE room_number = :room_number LIMIT 1');
        $duplicateCheck->execute(['room_number' => $roomNumber]);
        if ($duplicateCheck->fetch()) {
            respond(['error' => 'That room number already exists.'], 409);
        }

        try {
            $insert = $connection->prepare(
                "INSERT INTO rooms (room_number, room_type, capacity, monthly_rent, status)
                 VALUES (:room_number, :room_type, :capacity, :monthly_rent, 'available')"
            );
            $insert->execute([
                'room_number' => $roomNumber,
                'room_type' => $roomType,
                'capacity' => $capacity,
                'monthly_rent' => $rent,
            ]);
        } catch (PDOException $exception) {
            if ((string) $exception->getCode() === '23000') {
                respond(['error' => 'That room number already exists.'], 409);
            }
            throw $exception;
        }

        respond([
            'room' => [
                'id' => (int) $connection->lastInsertId(),
                'room_number' => $roomNumber,
                'room_type' => $roomType,
                'capacity' => (int) $capacity,
                'monthly_rent' => (float) $rent,
                'status' => 'available',
            ],
        ], 201);
    }

    if ($action === 'payments' && $method === 'GET') {
        $settings = $connection->query(
            'SELECT gcash_name, gcash_number, paypal_name, paypal_email,
                    maya_name, maya_number, bank_name, bank_account_name,
                    bank_account_number, cash_instructions
             FROM property_settings WHERE id = 1'
        )->fetch() ?: [];
        respond([
            'payments' => getPaymentRows($connection, 100),
            'payment_settings' => $settings,
        ]);
    }

    if ($action === 'update_payment_settings' && $method === 'POST') {
        $body = requestBody();
        $fields = [
            'gcash_name' => trim((string) ($body['gcash_name'] ?? '')),
            'gcash_number' => trim((string) ($body['gcash_number'] ?? '')),
            'paypal_name' => trim((string) ($body['paypal_name'] ?? '')),
            'paypal_email' => trim((string) ($body['paypal_email'] ?? '')),
            'maya_name' => trim((string) ($body['maya_name'] ?? '')),
            'maya_number' => trim((string) ($body['maya_number'] ?? '')),
            'bank_name' => trim((string) ($body['bank_name'] ?? '')),
            'bank_account_name' => trim((string) ($body['bank_account_name'] ?? '')),
            'bank_account_number' => trim((string) ($body['bank_account_number'] ?? '')),
            'cash_instructions' => trim((string) ($body['cash_instructions'] ?? '')),
        ];
        if ($fields['paypal_email'] !== '' && filter_var($fields['paypal_email'], FILTER_VALIDATE_EMAIL) === false) {
            respond(['error' => 'Enter a valid PayPal email address.'], 400);
        }
        $statement = $connection->prepare(
            'UPDATE property_settings
             SET gcash_name = :gcash_name,
                 gcash_number = :gcash_number,
                 paypal_name = :paypal_name,
                 paypal_email = :paypal_email,
                 maya_name = :maya_name,
                 maya_number = :maya_number,
                 bank_name = :bank_name,
                 bank_account_name = :bank_account_name,
                 bank_account_number = :bank_account_number,
                 cash_instructions = :cash_instructions
             WHERE id = 1'
        );
        $statement->execute($fields);
        respond(['success' => true]);
    }

    if ($action === 'mark_payment_paid' && $method === 'POST') {
        $body = requestBody();
        $paymentId = (int) ($body['payment_id'] ?? 0);
        if ($paymentId <= 0) {
            respond(['error' => 'A valid payment record is required.'], 400);
        }
        $statement = $connection->prepare(
            "UPDATE payments
             SET status = 'paid', paid_at = COALESCE(paid_at, NOW())
             WHERE id = :id AND status <> 'paid'"
        );
        $statement->execute(['id' => $paymentId]);
        if ($statement->rowCount() === 0) {
            respond(['error' => 'This payment is already marked paid or could not be found.'], 404);
        }
        respond(['success' => true]);
    }

    if ($action === 'maintenance' && $method === 'GET') {
        $statement = $connection->query(
            "SELECT m.id, m.title, m.location,
                    COALESCE(t.name, 'House manager') AS reported_by,
                    DATE_FORMAT(m.reported_at, '%b %d, %Y %h:%i %p') AS reported,
                    m.priority, m.status
             FROM maintenance_requests m
             LEFT JOIN tenants t ON t.id = m.tenant_id
             WHERE m.status <> 'completed'
             ORDER BY FIELD(m.status, 'new', 'in_progress', 'scheduled', 'completed'), m.reported_at DESC"
        );
        respond(['requests' => $statement->fetchAll()]);
    }

    if ($action === 'complete_maintenance' && $method === 'POST') {
        $body = requestBody();
        $requestId = (int) ($body['request_id'] ?? 0);
        if ($requestId <= 0) {
            respond(['error' => 'A valid maintenance request is required.'], 400);
        }

        $statement = $connection->prepare(
            "UPDATE maintenance_requests
             SET status = 'completed'
             WHERE id = :id AND status <> 'completed'"
        );
        $statement->execute(['id' => $requestId]);
        if ($statement->rowCount() === 0) {
            respond(['error' => 'This maintenance request was already completed or no longer exists.'], 404);
        }
        respond(['success' => true, 'request_id' => $requestId]);
    }

    if ($action === 'settings' && $method === 'GET') {
        $settings = $connection->query(
            'SELECT property_name, address, gcash_name, gcash_number, paypal_name,
                    paypal_email, maya_name, maya_number, bank_name,
                    bank_account_name, bank_account_number, cash_instructions
             FROM property_settings WHERE id = 1'
        )->fetch();
        $preferencesStatement = $connection->prepare(
            'SELECT preferred_city, timezone, date_time_format
             FROM users WHERE id = :id LIMIT 1'
        );
        $preferencesStatement->execute(['id' => (int) $_SESSION['user_id']]);
        respond([
            'settings' => $settings ?: ['property_name' => 'TCC Boarding House', 'address' => ''],
            'preferences' => $preferencesStatement->fetch() ?: [
                'preferred_city' => '',
                'timezone' => 'Asia/Manila',
                'date_time_format' => 'dd/MM/yyyy HH:mm',
            ],
        ]);
    }

    respond(['error' => 'Unknown API action.'], 404);
} catch (DatabaseConnectionException $exception) {
    error_log('Boarding House MySQL connection failed: ' . $exception->getPrevious()->getMessage());
    respond(['error' => 'Cannot connect to MySQL. Check config.php and make sure MySQL is running.'], 503);
} catch (Throwable $exception) {
    error_log('Boarding House API error: ' . $exception->getMessage());
    respond(['error' => 'The request could not be completed. Please try again.'], 500);
}
