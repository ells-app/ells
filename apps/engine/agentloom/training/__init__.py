"""Phase 8: train / register / eval stages.

Training is not done by the engine: the `train` node runs an external command (a Python of its own with the
training libraries) as a child process, watches its log and stops it by creating a STOP file (pause) or by
killing the process tree (cancel, which also gives the GPU memory back). The engine only gets progress lines.
"""
