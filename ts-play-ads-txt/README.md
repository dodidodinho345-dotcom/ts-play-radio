# TS PLAY — Rádio Online

App de rádio online com visual **vintage / retrô** de rádio antiga.

## Funcionalidades

- **Início**: estações mais votadas e mais ouvidas
- **Busca**: por nome de rádio
- **Explorar**: filtro por país + gênero/tag
- **Favoritos**: salvos no dispositivo (localStorage)
- **Histórico**: últimas estações ouvidas
- **Player**: play/pause, volume, visualizador de áudio (equalizer)
- **PWA**: funciona offline (shell do app) e pode ser instalado no celular
- Controles na tela de bloqueio (Media Session API)

## API

Usa a [Radio Browser API](https://api.radio-browser.info/) (pública e gratuita).

## Como rodar

```bash
# Na pasta do projeto
python3 -m http.server 8080
# Abra http://localhost:8080
```

Ou qualquer servidor estático (Netlify, Vercel, GitHub Pages, etc.).

> **Importante**: precisa ser servido via HTTP/HTTPS (não funciona abrindo o `index.html` direto no navegador por causa de módulos e service worker).

## Estrutura

```
radio-vintage/
├── index.html
├── css/style.css
├── js/app.js
├── sw.js              # Service Worker
├── manifest.json      # PWA
└── icons/
```

## Próximas melhorias possíveis

- Metadata de "agora tocando" (quando o stream fornecer)
- Notificações push para favoritos
- Equalizer mais elaborado / temas
- Modo carro / tela grande
- Lista de rádios brasileiras em destaque
