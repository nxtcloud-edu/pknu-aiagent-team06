CREATE DATABASE IF NOT EXISTS projectshare DEFAULT CHARACTER SET utf8mb4;
USE projectshare;

CREATE TABLE IF NOT EXISTS projects (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(100) NOT NULL,
    description TEXT NOT NULL,
    author VARCHAR(100) NOT NULL,
    category VARCHAR(20) NOT NULL DEFAULT '기타',
    repo_url VARCHAR(500) NOT NULL DEFAULT '',
    demo_url VARCHAR(500) NOT NULL DEFAULT '',
    thumbnail_url VARCHAR(500) NOT NULL DEFAULT '',
    tags VARCHAR(200) NOT NULL DEFAULT '',
    likes INT NOT NULL DEFAULT 0,
    views INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) DEFAULT CHARACTER SET utf8mb4;

INSERT INTO projects (title, description, author, category, tags, likes, views) VALUES
('Mini Everplanet Server', 'C++ Winsock 기반의 멀티플레이어 2D MMORPG 서버/클라이언트 구현', 'Sorepe', '게임', 'C++,TCP/IP,멀티스레드', 124, 312),
('개인 할 일 관리 서비스', '할 일 관리, 일정, 통계 기능을 제공하는 웹 애플리케이션', 'dev_kim', '웹', 'React,TypeScript,Spring Boot', 98, 276),
('간단한 3D 게임 엔진', 'DirectX 기반의 학습용 3D 게임 엔진 구현 (렌더링, 입력, 충돌 등)', 'minu', '시스템', 'C++,DirectX,그래픽스', 87, 421);
