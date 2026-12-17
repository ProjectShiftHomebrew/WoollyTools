#pragma once

#include "runtime/latte_shader.h"

#include <SDL3/SDL.h>
#include <GLES3/gl3.h>

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <map>
#include <regex>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <vector>

namespace nwii::runtime {

// Browser implementation of the small GPU surface used by WwhdRenderer.
// SDL's Emscripten build exposes the GLES renderer but not SDL_GPU, so this
// keeps the same texture/shader/draw contract while using the active WebGL2
// context created by SDL_CreateRenderer.
class WwhdGpu {
public:
    struct Texture {
        SDL_GPUTexture* handle{};
        uint32_t width{};
        uint32_t height{};
    };

    struct VertexStream {
        uint32_t location{};
        SDL_GPUVertexElementFormat format{};
        uint32_t pitch{};
        std::vector<uint8_t> data;
    };

    WwhdGpu() {
        if (glGetString(GL_VERSION) == nullptr) {
            fail("WebGL2 context is not current");
        }
        glGetIntegerv(GL_MAX_TEXTURE_SIZE, &max_texture_size_);
    }

    ~WwhdGpu() {
        for (const auto& [key, program] : programs_) {
            static_cast<void>(key);
            glDeleteProgram(program);
        }
        for (const auto& [texture, framebuffer] : framebuffers_) {
            glDeleteFramebuffers(1, &framebuffer);
            glDeleteTextures(1, &texture);
        }
        for (const GLuint texture : sampled_textures_) {
            glDeleteTextures(1, &texture);
        }
    }

    WwhdGpu(const WwhdGpu&) = delete;
    WwhdGpu& operator=(const WwhdGpu&) = delete;

    Texture create_target(uint32_t width, uint32_t height,
                          std::span<const uint8_t> pixels = {}) {
        const auto result = create_texture_impl(width, height, pixels);
        const GLuint texture = texture_id(result.handle);
        GLuint framebuffer{};
        glGenFramebuffers(1, &framebuffer);
        glBindFramebuffer(GL_FRAMEBUFFER, framebuffer);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0,
                               GL_TEXTURE_2D, texture, 0);
        if (glCheckFramebufferStatus(GL_FRAMEBUFFER) !=
            GL_FRAMEBUFFER_COMPLETE) {
            glDeleteFramebuffers(1, &framebuffer);
            release(result);
            fail("WebGL framebuffer is incomplete");
        }
        framebuffers_.emplace(texture, framebuffer);
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
        return result;
    }

    Texture create_texture(uint32_t width, uint32_t height,
                           std::span<const uint8_t> pixels) {
        const auto result = create_texture_impl(width, height, pixels);
        sampled_textures_.push_back(texture_id(result.handle));
        return result;
    }

    void upload(Texture texture, std::span<const uint8_t> pixels) {
        if (pixels.size() < static_cast<size_t>(texture.width) *
                                texture.height * 4) {
            fail("WebGL texture upload has insufficient RGBA data");
        }
        glBindTexture(GL_TEXTURE_2D, texture_id(texture.handle));
        glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
        glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0,
                        static_cast<GLsizei>(texture.width),
                        static_cast<GLsizei>(texture.height), GL_RGBA,
                        GL_UNSIGNED_BYTE, pixels.data());
        check_gl("WebGL texture upload");
    }

    void release(Texture texture) {
        if (texture.handle == nullptr) {
            return;
        }
        const GLuint texture_value = texture_id(texture.handle);
        if (const auto found = framebuffers_.find(texture_value);
            found != framebuffers_.end()) {
            glDeleteFramebuffers(1, &found->second);
            framebuffers_.erase(found);
        }
        std::erase(sampled_textures_, texture_value);
        glDeleteTextures(1, &texture_value);
    }

    void clear(Texture target, const std::array<float, 4>& color) {
        glBindFramebuffer(GL_FRAMEBUFFER, framebuffer_for(target));
        glViewport(0, 0, static_cast<GLsizei>(target.width),
                   static_cast<GLsizei>(target.height));
        glClearColor(color[0], color[1], color[2], color[3]);
        glClear(GL_COLOR_BUFFER_BIT);
        check_gl("WebGL render-target clear");
    }

    void draw(const std::tuple<uint32_t, uint32_t, uint32_t>& key,
              const LatteTranslation& translated, Texture target,
              std::span<const VertexStream> streams,
              std::span<const uint32_t> indices,
              std::span<const uint32_t> vertex_uniforms,
              std::span<const uint32_t> fragment_uniforms,
              std::span<const Texture> sampled) {
        if (indices.empty() || streams.empty()) {
            return;
        }
        const GLuint program = graphics_program(key, translated);
        glBindFramebuffer(GL_FRAMEBUFFER, framebuffer_for(target));
        glViewport(0, 0, static_cast<GLsizei>(target.width),
                   static_cast<GLsizei>(target.height));
        glDisable(GL_CULL_FACE);
        glDisable(GL_DEPTH_TEST);
        glEnable(GL_BLEND);
        glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE,
                            GL_ONE_MINUS_SRC_ALPHA);
        glUseProgram(program);

        GLuint vertex_array{};
        glGenVertexArrays(1, &vertex_array);
        glBindVertexArray(vertex_array);

        std::vector<GLuint> buffers(streams.size() + 3);
        glGenBuffers(static_cast<GLsizei>(buffers.size()), buffers.data());
        for (size_t index = 0; index < streams.size(); ++index) {
            const auto& stream = streams[index];
            if (stream.pitch < 4 || stream.pitch % 4 != 0) {
                cleanup_draw(vertex_array, buffers);
                fail("WebGL vertex stream has an invalid float stride");
            }
            glBindBuffer(GL_ARRAY_BUFFER, buffers[index]);
            glBufferData(GL_ARRAY_BUFFER,
                         static_cast<GLsizeiptr>(stream.data.size()),
                         stream.data.data(), GL_STREAM_DRAW);
            glEnableVertexAttribArray(stream.location);
            glVertexAttribPointer(stream.location,
                                  static_cast<GLint>(stream.pitch / 4),
                                  GL_FLOAT, GL_FALSE,
                                  static_cast<GLsizei>(stream.pitch), nullptr);
        }

        const GLuint vertex_uniform_buffer = buffers[streams.size()];
        const GLuint fragment_uniform_buffer = buffers[streams.size() + 1];
        const GLuint index_buffer = buffers[streams.size() + 2];
        upload_uniforms(vertex_uniform_buffer, 0, vertex_uniforms);
        upload_uniforms(fragment_uniform_buffer, 1, fragment_uniforms);

        for (size_t index = 0; index < sampled.size(); ++index) {
            glActiveTexture(GL_TEXTURE0 + static_cast<GLenum>(index));
            glBindTexture(GL_TEXTURE_2D, texture_id(sampled[index].handle));
            const uint32_t slot = translated.ps_sampler_slots[index];
            const GLint location =
                glGetUniformLocation(program, ("tex" + std::to_string(slot)).c_str());
            if (location >= 0) {
                glUniform1i(location, static_cast<GLint>(index));
            }
        }

        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, index_buffer);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER,
                     static_cast<GLsizeiptr>(indices.size_bytes()),
                     indices.data(), GL_STREAM_DRAW);
        glDrawElements(GL_TRIANGLES, static_cast<GLsizei>(indices.size()),
                       GL_UNSIGNED_INT, nullptr);
        check_gl("WebGL indexed draw");
        cleanup_draw(vertex_array, buffers);
    }

    std::vector<uint8_t> download(Texture texture) {
        const size_t size = static_cast<size_t>(texture.width) *
                            texture.height * 4;
        GLuint temporary_framebuffer{};
        GLuint framebuffer{};
        if (const auto found = framebuffers_.find(texture_id(texture.handle));
            found != framebuffers_.end()) {
            framebuffer = found->second;
        } else {
            glGenFramebuffers(1, &temporary_framebuffer);
            framebuffer = temporary_framebuffer;
            glBindFramebuffer(GL_FRAMEBUFFER, framebuffer);
            glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0,
                                   GL_TEXTURE_2D, texture_id(texture.handle), 0);
            if (glCheckFramebufferStatus(GL_FRAMEBUFFER) !=
                GL_FRAMEBUFFER_COMPLETE) {
                glDeleteFramebuffers(1, &temporary_framebuffer);
                fail("WebGL texture readback framebuffer is incomplete");
            }
        }

        glBindFramebuffer(GL_FRAMEBUFFER, framebuffer);
        std::vector<uint8_t> pixels(size);
        glPixelStorei(GL_PACK_ALIGNMENT, 1);
        glReadPixels(0, 0, static_cast<GLsizei>(texture.width),
                     static_cast<GLsizei>(texture.height), GL_RGBA,
                     GL_UNSIGNED_BYTE, pixels.data());
        glFinish();
        if (temporary_framebuffer != 0) {
            glDeleteFramebuffers(1, &temporary_framebuffer);
        }
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
        check_gl("WebGL texture readback");

        const size_t row_bytes = static_cast<size_t>(texture.width) * 4;
        std::vector<uint8_t> row(row_bytes);
        for (uint32_t y = 0; y < texture.height / 2; ++y) {
            auto* top = pixels.data() + static_cast<size_t>(y) * row_bytes;
            auto* bottom = pixels.data() +
                           static_cast<size_t>(texture.height - 1 - y) *
                               row_bytes;
            std::memcpy(row.data(), top, row_bytes);
            std::memcpy(top, bottom, row_bytes);
            std::memcpy(bottom, row.data(), row_bytes);
        }
        return pixels;
    }

    void wait_idle() { glFinish(); }

    bool smoke_test() {
        Texture target = create_target(16, 16);
        clear(target, {0.0f, 0.0f, 0.0f, 1.0f});

        const std::array<float, 12> positions{
            -1.0f, -1.0f, 0.0f, 1.0f,
             1.0f, -1.0f, 0.0f, 1.0f,
             0.0f,  1.0f, 0.0f, 1.0f,
        };
        VertexStream stream{};
        stream.location = 0;
        stream.pitch = 4 * sizeof(float);
        stream.data.resize(sizeof(positions));
        std::memcpy(stream.data.data(), positions.data(), sizeof(positions));

        LatteTranslation translated;
        translated.vertex_glsl =
            "#version 450\n"
            "layout(location=0) in vec4 a0;\n"
            "layout(location=0) out vec4 v0;\n"
            "void main(){v0=vec4(1.0);gl_Position=a0;}\n";
        translated.fragment_glsl =
            "#version 450\n"
            "layout(location=0) in vec4 v0;\n"
            "layout(location=0) out vec4 outColor0;\n"
            "void main(){outColor0=vec4(1.0,0.0,0.0,1.0);}\n";
        const std::array<uint32_t, 3> indices{0, 1, 2};
        draw({0xFFFF0001u, 0xFFFF0002u, 0xFFFF0003u}, translated,
             target, std::span<const VertexStream>{&stream, 1}, indices,
             {}, {}, {});
        const auto pixels = download(target);
        release(target);
        for (size_t offset = 0; offset + 3 < pixels.size(); offset += 4) {
            if (pixels[offset] > 200 && pixels[offset + 1] < 40 &&
                pixels[offset + 2] < 40) {
                return true;
            }
        }
        return false;
    }

private:
    static SDL_GPUTexture* texture_handle(GLuint texture) {
        return reinterpret_cast<SDL_GPUTexture*>(
            static_cast<uintptr_t>(texture));
    }

    static GLuint texture_id(SDL_GPUTexture* texture) {
        return static_cast<GLuint>(reinterpret_cast<uintptr_t>(texture));
    }

    static void fail(const char* message) {
        throw std::runtime_error(std::string{message} + ": " + SDL_GetError());
    }

    static void check_gl(const char* message) {
        const GLenum error = glGetError();
        if (error != GL_NO_ERROR) {
            throw std::runtime_error(std::string{message} +
                                     " (WebGL error " +
                                     std::to_string(error) + ")");
        }
    }

    static void replace_all(std::string& value, std::string_view from,
                            std::string_view to) {
        size_t position = 0;
        while ((position = value.find(from, position)) != std::string::npos) {
            value.replace(position, from.size(), to);
            position += to.size();
        }
    }

    static std::string webgl_source(std::string source) {
        replace_all(source, "#version 450\n",
                    "#version 300 es\nprecision highp float;\n"
                    "precision highp int;\n");
        replace_all(source, "layout(std140, set=1, binding=0)",
                    "layout(std140)");
        replace_all(source, "layout(std140, set=3, binding=0)",
                    "layout(std140)");
        static const std::regex sampler_layout{
            R"(layout\(set=[0-9]+, binding=[0-9]+\) )"};
        source = std::regex_replace(source, sampler_layout, "");
        static const std::regex varying_layout{
            R"(layout\(location=[0-9]+\) (out|in) (vec4 v[0-9]+;))"};
        source = std::regex_replace(source, varying_layout, "$1 $2");
        replace_all(source, "gl_VertexIndex", "gl_VertexID");
        replace_all(source, "gl_InstanceIndex", "gl_InstanceID");
        return source;
    }

    Texture create_texture_impl(uint32_t width, uint32_t height,
                                std::span<const uint8_t> pixels) {
        if (width == 0 || height == 0 ||
            width > static_cast<uint32_t>(max_texture_size_) ||
            height > static_cast<uint32_t>(max_texture_size_)) {
            fail("WebGL texture dimensions are unsupported");
        }
        GLuint texture{};
        glGenTextures(1, &texture);
        glBindTexture(GL_TEXTURE_2D, texture);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_REPEAT);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_REPEAT);
        glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8,
                     static_cast<GLsizei>(width),
                     static_cast<GLsizei>(height), 0, GL_RGBA,
                     GL_UNSIGNED_BYTE,
                     pixels.empty() ? nullptr : pixels.data());
        check_gl("WebGL texture allocation");
        return {texture_handle(texture), width, height};
    }

    GLuint framebuffer_for(Texture texture) const {
        const auto found = framebuffers_.find(texture_id(texture.handle));
        if (found == framebuffers_.end()) {
            throw std::runtime_error("WebGL render target is not registered");
        }
        return found->second;
    }

    static GLuint compile_shader(GLenum type, const std::string& source) {
        const GLuint shader = glCreateShader(type);
        const char* text = source.c_str();
        const GLint length = static_cast<GLint>(source.size());
        glShaderSource(shader, 1, &text, &length);
        glCompileShader(shader);
        GLint compiled{};
        glGetShaderiv(shader, GL_COMPILE_STATUS, &compiled);
        if (compiled != GL_TRUE) {
            GLint size{};
            glGetShaderiv(shader, GL_INFO_LOG_LENGTH, &size);
            std::string log(static_cast<size_t>(std::max(1, size)), '\0');
            glGetShaderInfoLog(shader, size, nullptr, log.data());
            glDeleteShader(shader);
            throw std::runtime_error("WebGL shader compilation failed: " +
                                     log);
        }
        return shader;
    }

    GLuint graphics_program(
        const std::tuple<uint32_t, uint32_t, uint32_t>& key,
        const LatteTranslation& translated) {
        if (const auto found = programs_.find(key); found != programs_.end()) {
            return found->second;
        }
        const GLuint vertex =
            compile_shader(GL_VERTEX_SHADER, webgl_source(translated.vertex_glsl));
        GLuint fragment{};
        try {
            fragment = compile_shader(
                GL_FRAGMENT_SHADER, webgl_source(translated.fragment_glsl));
        } catch (...) {
            glDeleteShader(vertex);
            throw;
        }
        const GLuint program = glCreateProgram();
        glAttachShader(program, vertex);
        glAttachShader(program, fragment);
        glLinkProgram(program);
        glDeleteShader(vertex);
        glDeleteShader(fragment);
        GLint linked{};
        glGetProgramiv(program, GL_LINK_STATUS, &linked);
        if (linked != GL_TRUE) {
            GLint size{};
            glGetProgramiv(program, GL_INFO_LOG_LENGTH, &size);
            std::string log(static_cast<size_t>(std::max(1, size)), '\0');
            glGetProgramInfoLog(program, size, nullptr, log.data());
            glDeleteProgram(program);
            throw std::runtime_error("WebGL program link failed: " + log);
        }
        const GLuint vs_block = glGetUniformBlockIndex(program, "VsRegs");
        if (vs_block != GL_INVALID_INDEX) {
            glUniformBlockBinding(program, vs_block, 0);
        }
        const GLuint ps_block = glGetUniformBlockIndex(program, "PsRegs");
        if (ps_block != GL_INVALID_INDEX) {
            glUniformBlockBinding(program, ps_block, 1);
        }
        programs_.emplace(key, program);
        return program;
    }

    static void upload_uniforms(GLuint buffer, GLuint binding,
                                std::span<const uint32_t> values) {
        if (values.empty()) {
            return;
        }
        glBindBuffer(GL_UNIFORM_BUFFER, buffer);
        glBufferData(GL_UNIFORM_BUFFER,
                     static_cast<GLsizeiptr>(values.size_bytes()),
                     values.data(), GL_STREAM_DRAW);
        glBindBufferBase(GL_UNIFORM_BUFFER, binding, buffer);
    }

    static void cleanup_draw(GLuint vertex_array,
                             const std::vector<GLuint>& buffers) {
        for (const auto buffer : buffers) {
            if (buffer != 0) {
                glDeleteBuffers(1, &buffer);
            }
        }
        if (vertex_array != 0) {
            glDeleteVertexArrays(1, &vertex_array);
        }
        glUseProgram(0);
    }

    GLint max_texture_size_{};
    std::map<GLuint, GLuint> framebuffers_;
    std::vector<GLuint> sampled_textures_;
    std::map<std::tuple<uint32_t, uint32_t, uint32_t>, GLuint> programs_;
};

} // namespace nwii::runtime
