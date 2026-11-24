# The cable check, in Docker only

`fake-ai.py` is an OpenAI-compatible stand-in for a model. It answers the agent's "write the value of its argument" calls
with a known design, document, script or app, and records what the request carried:
- `skill=yes`: the full skill text;
- `image_shown=yes`: a shared image;
- `revision=yes`: the previous version.

Run it as a container beside the test stack. It runs with the connector image's Python:

    docker run --rm --name fake-ai --network <stack network> -v "$PWD/containers/gateway/checks/cable/fake-ai.py:/f.py:ro" \
      --entrypoint python3 agentkubeapp/connector:latest /f.py

Point the test workspace's `providers.yaml` at it (`protocol: openai-chat`, `base_url: http://fake-ai:8080/v1`). Save it
through Settings (`PUT /api/providers`), which reloads the providers.

A scripted agent then walks the use cases, each step a `do` row with a `?` argument:
1. `render-flyer(html=?)` with a pasted image;
2. a revision;
3. `make-docs(content=?)`: Word, Excel, PDF;
4. `run-python(code=?)`;
5. `run-node(script=?)`;
6. `build-app(files=?)`: a Vite React build, on the dev tag;
7. `read_page`.

Result on 2026-11-14: all seven passed, React built in 6 s, and each round was one draft.
