    // MEMFreeToFrmHeap frees head (1), tail (2), or both (3), without
    // destroying the frame heap. Keep host allocator state and guest metadata
    // synchronized so subsequent allocations can reuse the released space.
    runtime.register_handler(
        "coreinit", "MEMFreeToFrmHeap",
        [this](CPUContext& cpu, GuestMemory&) {
            const uint32_t mode = cpu.gpr[4];
            if (mode & ~uint32_t{3})
                fault("invalid frame-heap free mode", mode, 4, cpu.pc);
            auto& heap = frame_heap(cpu.gpr[3], cpu.pc);
            if (mode & 1) heap.head = heap.start;
            if (mode & 2) heap.tail = heap.end;
            mirror_frame(heap);
            return HleAction::return_to_lr;
        });
