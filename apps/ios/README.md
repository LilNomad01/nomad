# NOMAD para iPhone

App nativo em SwiftUI. Abra `NOMAD.xcodeproj` no Xcode 16 ou mais novo.

- Conversa, ligação por voz, aprovações, tarefas e login são nativos; Laboratório 3D, memória e ajustes abrem dentro do app com a mesma sessão.
- Fala só com `NOMADURL` (Info.plist), pelas mesmas rotas da web. Nenhuma chave no aparelho.
- Fala → texto: reconhecimento da Apple. Texto → fala: `/api/voice/speak` (ElevenLabs, chave no servidor).
- Com Apple ID gratuito o app instalado vale 7 dias: aperte ▶ no Xcode de novo para renovar. Sem push nem TestFlight nesse plano.
