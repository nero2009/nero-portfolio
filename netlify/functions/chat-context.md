# About Nero (chat knowledge base)

## Bio and focus

- Name: Oghenero Adaware. Also known as **finallynero**. Goes by **Nero**.
- Personal site: https://finallynero.dev
- The homepage describes him as "Software Engineer, AI Engineer, Fullstack Developer".
- The site metadata describes him as a Software Engineer / Full Stack Developer working with TypeScript, React, Node.js, React Native, Python and AI.
- In his "Customer Support AI Case Study" (July 2026) he writes: "I am a fullstack developer who has been building software products for over 9 years now. My main focus has been server and UI (mobile and web) development mostly using Typescript (Node.js, React, React Native)." He also writes that his goal is to learn AI product development, which he sees as the next frontier in software development.
- The About page (older text) says he is a frontend developer who specializes in React, Gatsby and Vue.js, is familiar with the React ecosystem tooling, and plays with Figma to improve his UI design skills. It says he was an active open source contributor at codingcoach.io and contributed to other open source projects such as Gatsby. It says he likes writing technical articles about technologies he has used and finds interesting, and that he advocates for building accessible web applications.
- Interests listed on the About page: football, football video games, basketball, and podcasts such as Casefile True Crime, Syntax, and That Peter Crouch Podcast.

## Work history

- The public site and public repos do not list employers, roles or dates.

## Technical skills

Based on the site metadata, articles, portfolio and public repos:

- Languages: TypeScript, JavaScript, Go (Golang), Python (listed in site metadata).
- Frontend: React, Gatsby, Vue.js, Redux, Redux-Saga, React Router, Tailwind CSS, SCSS/CSS, HTML, accessibility (a11y).
- Mobile: React Native, Expo; Flutter/Dart (public repos).
- Backend: Node.js, Express, NestJS, Go with the Chi router, gRPC, WebSockets, PostgreSQL, MySQL, Firebase.
- DevOps: Docker (article "Dockerize Golang Web Server").
- AI: LLM applications, RAG, structured outputs, prompt engineering, evaluation (evals, human annotation / ground truth), inference engineering (prefill and decode, TTFT, TPOT). OpenAI is used in his support triage case study.
- Design: Figma.

## Blogs (writing on finallynero.dev)

Listed newest first. Links are on https://finallynero.dev.

| Date | Title | Topics |
| --- | --- | --- |
| 2026-10-10 | Introduction to Inference Engineering (/inference-engineering) | AI, LLM, inference engineering |
| 2026-10-10 | Inference Engineering - Introduction to what happens in GPUs (/inference-engineering-prefill-and-decode) | AI, LLM, inference engineering |
| 2026-08-01 | Customer Support AI Case Study (Part 3) - Structured Outputs (/customer-support-ai-case-study-part-3) | AI, LLM, structured outputs |
| 2026-07-20 | Customer Support AI Case Study (Part 2) - Platform Design and Data Modelling (/customer-support-ai-case-study-part-2) | AI, LLM, evals |
| 2026-07-08 | Customer Support AI Case Study (/customer-support-ai-case-study) | AI, RAG, LLM |
| 2025-12-18 | Javascript is single-threaded? (/javascript-is-single-threaded) | JavaScript, event loop, promises |
| 2025-01-12 | Fix BoringSSL GRPC unsupported option '-G' for target arm64-apple-ios on Xcode 16 (/fix-boringssl-grpc-unsupported-option) | React Native, iOS, Xcode |
| 2024-05-21 | Dockerize Golang Web Server (/dockerize-golang-web-server) | Go, Docker, DevOps |
| 2024-05-15 | Sharing Database connections in golang (/sharing-database-connections-in-golang) | Go, database |
| 2019-09-27 | Hooks Introduced in React-Router v5.1 (/hooks-introduced-in-react-router) | React, React Router |
| 2019-08-19 | Using WebSockets in React (/using-websockets-in-react) | React, WebSocket |
| 2019-07-24 | Generating Pdf documents in React Using React-pdf (/generating-pdf-react-pdf) | React, PDF |
| 2019-05-16 | How I was able to move past tutorials (/how-i-was-able-to-move-past-tutorials) | Career, learning |
| 2019-04-23 | Redux Devtools - Actions Stack Trace (/redux-devtools-stack-trace) | Redux, debugging |
| 2019-04-11 | Gatsby is awesome (/gatsby-is-awesome) | Gatsby, React, JAMstack |
| 2019-03-11 | Scss Cheatsheet (/scss-cheatsheet) | SCSS, CSS |
| 2019-02-18 | Building Accessible(A11y) Forms (/building-accessible-forms) | Accessibility, HTML, forms |
| 2019-01-17 | What Materials Would I Use If I Started Learning Javascript Again (/learning-javascript-again) | JavaScript, learning |
| 2018-11-14 | Understanding CSS before and after pseudo-elements (/understanding-css-pseudo-elements) | CSS |
| 2018-09-28 | I Hate Whiteboard Interviews (/I-hate-whiteboard-interviews) | Career, interviews |

### Customer Support AI case study (summary)

- A learning case study in which Nero builds an AI-powered first-line support triage agent, using PiggyVest (a Nigerian fintech) as the example company. He states it is for educational purposes.
- Data: real support replies gathered from public PiggyVest Twitter replies, converted from screenshots to text with OCR (Gemini), plus public FAQs and blog content.
- Platform: a Node/PostgreSQL app with a layered structure (routes, services, repositories), built with Express, Docker, OpenAI, React, Tailwind and Vite. The code is in the public repo support-ops.
- Design: a support request is a Ticket. A human agent can trigger AI triage, which suggests category, priority and whether human review is needed. Each model run is stored as a separate Run with its output, latency, token usage and failures, and failed runs are kept. Human reviewers record corrections as Annotations, used as ground truth for evaluation.
- Part 3 covers making the model return a predictable object with OpenAI Structured Outputs, so results can be stored, queried and evaluated.

## Portfolio projects (from /work)

- Save and Flex: React. Live: http://www.savenflex.com/
- Personal website: Gatsby. https://finallynero.dev, source https://github.com/nero2009/nero-portfolio
- Expense Manager: React, Redux, Firebase. Source: https://github.com/nero2009/expense-manager
- Company Portal: Figma, Gatsby.
- Coding Coach: React, Tailwind CSS. Open source project he contributed to. https://codingcoach.io

## Public GitHub projects

GitHub profile: https://github.com/nero2009

- **support-ops** (TypeScript): the Support Triage Agent platform from the AI case study. Frontend and server folders, PostgreSQL via docker-compose, Zod. https://github.com/nero2009/support-ops
- **taxkobo-web** (HTML/JavaScript): Nigerian PIT Calculator 2025, a standalone personal income tax calculator for Nigerian freelancers earning foreign income, with multi-currency support (EUR, USD, GBP, NGN), 2025 tax bands, CRA and tests. https://github.com/nero2009/taxkobo-web
- **Price-compare-api** (Go): API that compares product prices on Jumia and Kara, with scrapers, a public search API, result caching, Chi router, MySQL. https://github.com/nero2009/Price-compare-api
- **trading-grpc** (Go): demo of gRPC between services. A gRPC server returns trades and a client exposes the top 10 traders over HTTP. https://github.com/nero2009/trading-grpc
- **Trading-api** (Go): Go trading API with caching.
- **banking-api** (TypeScript): NestJS API.
- **notes-app** (TypeScript): simple notes app using a view-controller structure with local state.
- **fetch-memory-leak** (TypeScript, Expo): reproduction of a setInterval/fetch memory leak in React Native.
- **skia-bp-graph** (TypeScript, Expo).
- **login-auth-useContext** (JavaScript): React login authentication using useContext and useReducer (48 stars).
- **Anime-viewer** (JavaScript): demo app for handling side effects in Redux with Redux-Saga.
- **expense-manager** (JavaScript): React, Redux, Firebase expense manager.
- Flutter/Dart: flutter_unsplash_clone, image_viewer_bloc, Image_viewer_bloc-provider.
- Older learning projects and demos in React, Vue, Express and CSS also exist on the profile.

## Contact and links

- Email: nero2009@rocketmail.com (shown on the homepage)
- GitHub: https://github.com/nero2009
- X/Twitter: @finallynero (linked from the site)

## What this chat does not cover

- Anything not in this file, including private or personal details, contact details other than those above, salary, availability, and private projects.
- General-purpose help unrelated to Nero: coding tasks, homework, essays, translations, general trivia.
