FROM node:22.23.4
WORKDIR /app
RUN command -v prlimit || (apt-get update && apt-get install -y --no-install-recommends util-linux && rm -rf /var/lib/apt/lists/*)

COPY package.json yarn.lock ./

RUN yarn install --frozen-lockfile

COPY . .

RUN mkdir -p /cli && \
curl -L https://github.com/BRL-CAD/brlcad/releases/download/rel-7-40-2/BRL-CAD_7.40.2_Linux_x86_64.tar.bz2 -o /cli/brlcad.tar.bz2 && \
ls -l /cli && \
ls -lh /cli/brlcad.tar.bz2 && \
tar -xvjf /cli/brlcad.tar.bz2 -C /cli && \
ls -l /cli && \
chmod -R +x /cli/BRL-CAD_7.40.2_Linux_x86_64 && \
ls -l /cli/

ENV PATH="/cli/BRL-CAD_7.40.2_Linux_x86_64/bin:$PATH"
RUN echo 'export PATH="/cli/BRL-CAD_7.40.2_Linux_x86_64/bin:$PATH"'

ENV STORAGE_ROOT="/data/storage"
RUN mkdir -p /data/storage/tmp /data/storage/models && chmod -R 700 /data/storage
VOLUME ["/data/storage"]

RUN npx prisma generate

RUN yarn build

EXPOSE 3000
CMD ["sh", "-c", "npx prisma migrate deploy && yarn start:prod"]
