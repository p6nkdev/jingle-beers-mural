# Jingle Beers · Mural de recados

Mural da ressaca da P2 e despedida da gestão da Atlética Fatec ZL.
Node.js puro (sem dependências), banco SQLite e Docker Compose.

## Subir

```bash
cp .env.example .env      # troque ADMIN_SENHA
docker compose up -d --build
```

Abra http://localhost:3000.

| Endereço | O que é |
|---|---|
| `/` | Mural com o botão "Deixar meu recado" |
| `/#recado` | Formulário (mensagem + nome) |
| `/#qr` | Cartaz com o QR code pra imprimir ou postar |
| `/admin` | Moderação: ocultar, mostrar ou apagar recados |

Os recados ficam no volume `recados` (`/app/data/recados.db`), então sobrevivem a `docker compose down` e rebuilds.
Só `docker compose down -v` apaga os dados.

## Colocar na internet

Pra quem lê o QR conseguir abrir, o mural precisa de um endereço público. Opções:

- **VPS** (DigitalOcean, Hetzner, Oracle Free Tier…) com um proxy HTTPS na frente, por exemplo Caddy:
  ```
  mural.seudominio.com.br {
      reverse_proxy localhost:3000
  }
  ```
  Nesse caso use `TRUST_PROXY=true` no `.env`.
- **Só pro dia do rolê**, rodando no seu notebook: `cloudflared tunnel --url http://localhost:3000` gera um link https temporário. O link muda a cada vez que você roda, então gere o QR depois de subir.

Depois coloque o endereço em `URL_PUBLICA` no `.env`, rode `docker compose up -d` de novo e abra `/#qr` pra pegar o cartaz.

## Rodar sem Docker

Precisa de Node 22.13 ou mais novo.

```bash
ADMIN_SENHA=teste npm start
```

## Backup

```bash
docker compose cp mural:/app/data/recados.db ./recados-backup.db
```

## API

- `GET /api/recados`: recados visíveis, mais novos primeiro
- `POST /api/recados` `{ "nome": "...", "mensagem": "..." }`: nome 2–40 caracteres, mensagem 2–500
- `GET /api/admin/recados`, `PATCH /api/admin/recados/:id` `{ "oculto": true }`, `DELETE /api/admin/recados/:id`: precisam do header `Authorization: Bearer <ADMIN_SENHA>`
