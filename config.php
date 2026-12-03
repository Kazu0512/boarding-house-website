<?php
declare(strict_types=1);

final class DatabaseConnectionException extends RuntimeException
{
}

function database(): PDO
{
    static $connection = null;
    if ($connection instanceof PDO) {
        return $connection;
    }

    $host = getenv('BOARDING_HOUSE_DB_HOST') ?: '127.0.0.1';
    $port = getenv('BOARDING_HOUSE_DB_PORT') ?: '3306';
    $name = getenv('BOARDING_HOUSE_DB_NAME') ?: 'boarding_house';
    $username = getenv('BOARDING_HOUSE_DB_USER') ?: 'root';
    $password = getenv('BOARDING_HOUSE_DB_PASSWORD');
    if ($password === false) {
        $password = '';
    }

    $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', $host, $port, $name);
    try {
        $connection = new PDO($dsn, $username, $password, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_TIMEOUT => 5,
        ]);
    } catch (PDOException $exception) {
        throw new DatabaseConnectionException('Could not connect to MySQL.', 0, $exception);
    }

    return $connection;
}
