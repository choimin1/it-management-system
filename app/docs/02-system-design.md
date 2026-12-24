# 시스템 및 데이터베이스 설계

## 구성
```mermaid
flowchart LR
  A[브라우저 UI] -->|HTTP JSON| B[Node HTTP API]
  B --> C[인증 및 역할 검사]
  C --> D[SQLite]
```

브라우저는 REST API로 요청한다. 서버는 세션 및 역할을 검증하고, 매개변수 바인딩 쿼리와 트랜잭션으로 데이터를 처리한다. SQLite 파일은 서버 로컬에서 보존되며 샘플 데이터는 최초 실행에서만 초기화한다. v1.0 DB 업데이트는 기존 행을 유지하며 tickets의 원인·조치 컬럼만 추가한다(스키마 버전 2).

## ERD
```mermaid
erDiagram
  USERS ||--o{ TICKETS : requests
  USERS o|--o{ TICKETS : assigned
  ASSETS o|--o{ TICKETS : relates
  USERS ||--o{ AUDIT_LOGS : acts
  USERS ||--o{ SESSIONS : authenticates
  USERS {
    int id PK
    string username UK
    string password_hash
    string role
  }
  ASSETS {
    int id PK
    string code UK
    string category
    string status
  }
  TICKETS {
    int id PK
    int requester_id FK
    int asset_id FK
    int assignee_id FK
    string priority
    string status
    string root_cause
    string resolution
  }
  AUDIT_LOGS {
    int id PK
    int user_id FK
    string action
    string entity
    int entity_id
  }
  SESSIONS {
    string token_hash PK
    int user_id FK
    int expires_at
  }
```
업무 요청은 자산, 사용자 참조를 FK로 분리한다. 자산 코드와 사용자 ID는 고유 제약을 적용한다. 로그 대상은 여러 엔터티를 참조하므로 일반 식별자로 유지하며, 로그 자체는 UI에서 수정할 수 없다. 자산의 부서명/사용자명은 초기 시연 편의를 위해 문자열로 관리한다. 실제 운영 확장 시 부서·자산 사용자 배정 이력을 별도 테이블로 정규화한다.

## API
| Method | Path | 기능 |
|---|---|---|
| POST | /api/login | 로그인 |
| GET | /api/me | 세션 확인 |
| POST | /api/logout | 세션 종료 |
| GET | /api/dashboard | 역할별 집계 |
| GET, POST | /api/assets | 자산 조회/등록 |
| PUT | /api/assets/:id | 자산 수정 |
| GET, POST | /api/tickets | 요청 조회/접수 |
| PUT | /api/tickets/:id | 담당자 및 상태 변경 |
| GET | /api/operators | 담당자 목록 |
| GET, POST | /api/users | 사용자 목록 및 신규 등록 |
| PUT | /api/users/:id | 역할 및 활성 상태 변경 |
| GET | /api/assets/:id/history | 자산별 변경 이력 |
| GET | /api/export/assets | 자산 CSV |
| GET | /api/export/tickets | 요청 CSV |
| GET | /api/logs | 감사 로그 |

## 보안 및 배포 검토
시연은 기본적으로 127.0.0.1에만 바인딩한다. DEMO_MODE=0 및 ADMIN_PASSWORD 지정 시 새 DB에는 시연 사용자와 업무 데이터를 생성하지 않는다. HTTPS 환경에서는 SECURE_COOKIE=1을 사용할 수 있다. 상용 운영에서는 TLS, SSO, 비밀 관리, CSRF 정책, 로그 보존·권한 분리, DB 백업, 부하 테스트 및 보안 검토가 추가로 필요하다. 현재 시연판은 계정 등록과 역할·활성 상태 변경을 지원한다. 비밀번호 재설정, SSO 연동, 운영 정책은 후속 기능이다.
